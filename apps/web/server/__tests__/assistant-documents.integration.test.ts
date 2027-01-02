import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../../../packages/db/schema/index";
import { createRouter, type TRPCContext } from "../trpc";

const webhook = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/webhook-dispatcher", () => ({ dispatchWebhookEvent: webhook }));
const integration = process.env.ASSISTANT_DOCUMENT_DB_INTEGRATION === "1" ? describe : describe.skip;
integration("reviewed document import with isolated PostgreSQL", () => {
  it("checks clinic and actor, persists atomically and replays confirmations", async () => {
    const raw = process.env.ASSISTANT_TEST_OWNER_URL;
    if (!raw || process.env.ASSISTANT_TEST_ISOLATED !== "1") throw Error("A disposable test database is required");
    const url = new URL(raw);
    if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/assistant_test" || url.port !== "64801") throw Error("Refusing non-test database");
    const owner = postgres(url.toString(), { max: 2 });
    const ownerDb = drizzle(owner, { schema });
    const appUrl = new URL(url); appUrl.username = "openpims_app"; appUrl.password = process.env.OPENPIMS_APP_DB_PASSWORD!;
    const app = postgres(appUrl.toString(), { max: 8 });
    const db = drizzle(app, { schema });
    const original = process.env.DATABASE_URL; process.env.DATABASE_URL = appUrl.toString();
    try {
      const [role] = await app`select current_user, rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
      expect(role).toMatchObject({ current_user: "openpims_app", rolsuper: false, rolbypassrls: false });
      const [practice, other] = await ownerDb.insert(schema.practices).values(["Main", "Other"].map(name => ({ name: `Synthetic ${name}`, country: "US", currency: "usd", taxRatePercent: "0.00" }))).returning();
      const [vet, front, colleague, outsider] = await ownerDb.insert(schema.users).values([{ practiceId: practice!.id, role: "veterinarian" as const }, { practiceId: practice!.id, role: "front_desk" as const }, { practiceId: practice!.id, role: "veterinarian" as const }, { practiceId: other!.id, role: "admin" as const }].map(p => ({ ...p, name: "Synthetic staff", email: `${randomUUID()}@example.invalid`, passwordHash: "synthetic" }))).returning();
      const [client] = await ownerDb.insert(schema.clients).values({ practiceId: practice!.id, firstName: "Synthetic", lastName: "Owner" }).returning();
      const [patient] = await ownerDb.insert(schema.patients).values({ practiceId: practice!.id, clientId: client!.id, name: "SyntheticPet", species: "canine" }).returning();
      const { assistantDocumentsRouter } = await import("../routers/assistant-documents");
      const router = createRouter({ assistantDocuments: assistantDocumentsRouter });
      const caller = (actor = vet!) => router.createCaller({ db, session: { expires: "2099-01-01", user: { id: actor.id, practiceId: actor.practiceId, name: actor.name, email: actor.email, role: actor.role } } } as TRPCContext);
      const plan = { patientId: patient!.id, destination: "lab_results" as const, language: "en" as const, title: "Synthetic test", sourceDate: "03.04.2022", findings: [{ label: "pH", value: "6.5", unit: "", reference: "5–7", page: 1 }], uncertainty: "Verify writing" };
      await expect(caller(front!).assistantDocuments.preview(plan)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller(outsider!).assistantDocuments.preview(plan)).rejects.toMatchObject({ code: "NOT_FOUND" });
      const preview = await caller().assistantDocuments.preview(plan);
      await expect(caller(colleague!).assistantDocuments.get({ id: preview.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await ownerDb.select().from(schema.labResults).where(eq(schema.labResults.patientId, patient!.id))).toHaveLength(0);
      expect(await ownerDb.select().from(schema.clinicalNotes).where(eq(schema.clinicalNotes.patientId, patient!.id))).toHaveLength(0);
      const [a,b] = await Promise.all([caller().assistantDocuments.confirm({ id: preview.id }), caller().assistantDocuments.confirm({ id: preview.id })]);
      expect([a.replay,b.replay].sort()).toEqual([false,true]);
      expect(a.labIds).toEqual(b.labIds);
      const labs = await ownerDb.select().from(schema.labResults).where(eq(schema.labResults.patientId, patient!.id));
      expect(labs).toHaveLength(1); expect(labs[0]?.resultValue).toBe("6.5");
      const notes = await ownerDb.select().from(schema.clinicalNotes).where(eq(schema.clinicalNotes.patientId, patient!.id));
      expect(notes).toHaveLength(1); expect(notes[0]?.content).toContain("03.04.2022"); expect(notes[0]?.content).toContain("5–7");
      const [completed] = await ownerDb.select().from(schema.assistantDocumentDrafts).where(eq(schema.assistantDocumentDrafts.id, preview.id));
      expect(completed?.plan).toBeNull();
      const rollback = await caller().assistantDocuments.preview(plan);
      await owner.unsafe(`create or replace function test_reject_document_lab() returns trigger language plpgsql as $$ begin if NEW.test_name like 'Synthetic test:%' then raise exception 'test failure'; end if; return NEW; end $$`);
      await owner.unsafe(`create trigger test_reject_document_lab before insert on lab_results for each row execute function test_reject_document_lab()`);
      const hooksBefore = webhook.mock.calls.length;
      try {
        await expect(caller().assistantDocuments.confirm({ id: rollback.id })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
        expect(await ownerDb.select().from(schema.clinicalNotes).where(eq(schema.clinicalNotes.patientId, patient!.id))).toHaveLength(1);
        expect(webhook.mock.calls.length).toBe(hooksBefore);
      } finally { await owner.unsafe(`drop trigger test_reject_document_lab on lab_results`); }
      const recovered = await caller().assistantDocuments.confirm({ id: rollback.id });
      expect(recovered.replay).toBe(false);
      const consultation = await caller().assistantDocuments.preview({ ...plan, destination: "medical_record", title: "Synthetic consultation" });
      const consultationResult = await caller().assistantDocuments.confirm({ id: consultation.id });
      expect(consultationResult.labIds).toEqual([]);
      expect(await ownerDb.select().from(schema.clinicalNotes).where(eq(schema.clinicalNotes.patientId, patient!.id))).toHaveLength(3);
      expect(await ownerDb.select().from(schema.labResults).where(eq(schema.labResults.patientId, patient!.id))).toHaveLength(2);
      if (process.env.FILE_STORAGE_PROVIDER === "filesystem" && process.env.ASSISTANT_TEST_STORAGE === "1") {
        const { readPrimaryObject } = await import("@/lib/s3");
        const docs = caller().assistantDocuments;
        const body = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
        const original = { mimeType: "image/png" as const, size: body.length, sha256: createHash("sha256").update(body).digest("hex") };
        const report = { ...plan, original, findings: [{ ...plan.findings[0]!, label: "Glucose", value: "5.2", unit: "mmol/L", reference: "see appendix" }] };
        for (const reason of ["discard", "replace", "expire"]) {
          const pending = await docs.preview(report);
          expect(await docs.reserve({ id: pending.id, acknowledgeRepeat: false })).toBe("reserved");
          if (reason === "discard") await docs.discard({ id: pending.id });
          if (reason === "replace") await docs.preview(report);
          if (reason === "expire") {
            const { purgeExpiredAssistantRegistrations } = await import("@/lib/assistant/retention");
            const { withSystem } = await import("@/lib/tenant-db");
            await ownerDb.update(schema.assistantDocumentDrafts).set({ expiresAt: new Date(0) })
              .where(eq(schema.assistantDocumentDrafts.id, pending.id));
            await withSystem(db, tx => purgeExpiredAssistantRegistrations(tx));
          }
          const [retired] = await ownerDb.select().from(schema.files).where(eq(schema.files.idempotencyKey, pending.id));
          expect(retired?.storageStatus).toBe("cleanup_pending");
          expect(retired?.deletedAt).toBeInstanceOf(Date);
        }
        const { id } = await docs.preview(report);
        await expect(docs.confirm({ id, bytes: body.toString("base64") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
        expect(await docs.reserve({ id, acknowledgeRepeat: false })).toBe("reserved");
        const wrong = Buffer.from(body);
        wrong[20] = 123;
        await expect(docs.confirm({ id, bytes: wrong.toString("base64") })).rejects.toMatchObject({ code: "CONFLICT" });
        const send = () => docs.confirm({ id, bytes: body.toString("base64") });
        const results = await Promise.all([send(), send()]);
        expect(results.map(r => r.replay).sort()).toEqual([false, true]);
        expect(results[0]!.labIds).toEqual(results[1]!.labIds);
        const reports = await docs.reports({ patientId: plan.patientId });
        expect(reports).toHaveLength(1);
        expect(reports[0]?.references[0]?.reference).toBe("see appendix");
        expect(await caller(outsider!).assistantDocuments.reports({ patientId: plan.patientId })).toEqual([]);
        const [file] = await ownerDb.select().from(schema.files).where(eq(schema.files.idempotencyKey, id));
        const stored = await readPrimaryObject(file!.fileKey, { maxBytes: 1024 });
        expect(stored.status).toBe("available");
        if (stored.status === "available") expect(Buffer.from(stored.body)).toEqual(body);
        const again = await docs.preview(report);
        expect(await docs.reserve({ id: again.id, acknowledgeRepeat: true })).toBe("duplicate");
        const other = await docs.preview({ ...report, original: { ...original, sha256: createHash("sha256").update(wrong).digest("hex") } });
        expect(await docs.reserve({ id: other.id, acknowledgeRepeat: false })).toBe("repeat");
      }
      const stale = await caller().assistantDocuments.preview(plan);
      await ownerDb.update(schema.patients).set({ name: "Changed" }).where(eq(schema.patients.id, patient!.id));
      await expect(caller().assistantDocuments.confirm({ id: stale.id })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await ownerDb.select().from(schema.labResults).where(and(eq(schema.labResults.patientId, patient!.id), eq(schema.labResults.testName, "Synthetic test: pH")))).toHaveLength(2);
    } finally { process.env.DATABASE_URL = original; await app.end({ timeout: 5 }); await owner.end({ timeout: 5 }); }
  }, 60000);
});
