import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import * as schema from "../../../../packages/db/schema/index";
import { createRouter, type TRPCContext } from "../trpc";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";

/** Use only the dedicated, disposable PostgreSQL container named for this test. */
async function disposableClinic() {
  const raw = process.env.ASSISTANT_TEST_OWNER_URL;
  const password = process.env.OPENPIMS_APP_DB_PASSWORD;
  if (!raw || !password || process.env.ASSISTANT_TEST_ISOLATED !== "1") throw new Error("An explicitly isolated assistant test database is required");
  const url = new URL(raw);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/assistant_test") throw new Error("Refusing a non-disposable database");
  const owner = postgres(url.toString(), { max: 2 });
  const appUrl = new URL(url); appUrl.username = "openpims_app"; appUrl.password = password;
  const app = postgres(appUrl.toString(), { max: 8 });
  const [role] = await app`select current_user, rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
  if (role?.current_user !== "openpims_app" || role.rolsuper || role.rolbypassrls) throw new Error("The test must use the restricted application role");
  return { owner, ownerDb: drizzle(owner, { schema }), db: drizzle(app, { schema }), appUrl: appUrl.toString(), close: async () => { await app.end({ timeout: 5 }); await owner.end({ timeout: 5 }); } };
}

const webhook = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/webhook-dispatcher", () => ({ dispatchWebhookEvent: webhook }));

const integration = process.env.ASSISTANT_REGISTRATION_DB_INTEGRATION === "1" ? describe : describe.skip;
integration("assistant registration with PostgreSQL and RLS", () => {
  it("reviews matches, enforces permissions, rolls back failures and is idempotent under concurrency", async () => {
    const fixture = await disposableClinic();
    const originalUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = fixture.appUrl;
    try {
      const { assistantRegistrationRouter } = await import("../routers/assistant-registration");
      const { assistantRouter } = await import("../routers/assistant");
      const { purgeExpiredAssistantRegistrations } = await import("@/lib/assistant/retention");
      const { withSystem } = await import("@/lib/tenant-db");
      const db = fixture.ownerDb;
      const [practice, otherPractice] = await db.insert(schema.practices).values(["Main", "Other"].map(name => ({ name: `Synthetic ${name}`, country: "US", currency: "usd", taxRatePercent: "0.00" }))).returning();
      const people = await db.insert(schema.users).values([
        { practiceId: practice!.id, role: "veterinarian" as const },
        { practiceId: practice!.id, role: "front_desk" as const },
        { practiceId: practice!.id, role: "veterinarian" as const },
        { practiceId: otherPractice!.id, role: "admin" as const },
      ].map(person => ({ ...person, name: "Synthetic staff", email: `${randomUUID()}@example.invalid`, passwordHash: "synthetic" }))).returning();
      const [vet, front, colleague, outsider] = people;
      const router = createRouter({ assistantRegistration: assistantRegistrationRouter, assistant: assistantRouter });
      const caller = (actor = vet!) => router.createCaller({ db: fixture.db, session: { expires: "2099-01-01", user: { id: actor.id, practiceId: actor.practiceId, name: actor.name, email: actor.email, role: actor.role } } } as TRPCContext);
      const base = { client: { kind: "new" as const, firstName: "Synthetic", lastName: "Owner", phone: "+15550100000" }, patient: { kind: "new" as const, name: "SyntheticPet", species: "canine" as const } };

      await expect(caller(front!).assistantRegistration.preview(base)).rejects.toMatchObject({ code: "FORBIDDEN" });
      const preview = await caller().assistantRegistration.preview(base);
      expect(preview.clientMatches).toEqual([]);
      expect(preview.patientMatches).toEqual([]);
      await expect(caller().assistant.prepare({ text: "A correction", language: "uk", history: [], files: [] })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(caller(outsider!).assistantRegistration.getDraft({ id: preview.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(caller(colleague!).assistantRegistration.confirm({ id: preview.id, acknowledgeMatches: true })).rejects.toMatchObject({ code: "NOT_FOUND" });

      const concurrent = await Promise.all([caller().assistantRegistration.confirm({ id: preview.id, acknowledgeMatches: false }), caller().assistantRegistration.confirm({ id: preview.id, acknowledgeMatches: false })]);
      expect(concurrent.map(result => result.replay).sort()).toEqual([false, true]);
      expect(concurrent[0]!.clientId).toBe(concurrent[1]!.clientId);
      expect(concurrent[0]!.patientId).toBe(concurrent[1]!.patientId);
      expect((await db.select().from(schema.clients).where(and(eq(schema.clients.practiceId, practice!.id), eq(schema.clients.firstName, "Synthetic"))))).toHaveLength(1);
      expect((await db.select().from(schema.patients).where(and(eq(schema.patients.practiceId, practice!.id), eq(schema.patients.name, "SyntheticPet"))))).toHaveLength(1);
      const [completed] = await db.select().from(schema.assistantRegistrationDrafts).where(eq(schema.assistantRegistrationDrafts.id, preview.id));
      expect(completed?.plan).toBeNull();
      expect(completed?.clientMatchIds).toEqual([]);
      expect(webhook).toHaveBeenCalledTimes(2);

      const found = await caller().assistantRegistration.search({ query: "Synthetic" });
      expect(found.clientMatches.map(item => item.id)).toContain(concurrent[0]!.clientId);
      expect(found.patientMatches.map(item => item.id)).toContain(concurrent[0]!.patientId);
      expect((await caller(outsider!).assistantRegistration.search({ query: "Synthetic" })).clientMatches).toEqual([]);
      const evidence = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.practiceId, practice!.id), eq(schema.auditLog.entityType, "assistant_registration")));
      expect(evidence.every(row => JSON.stringify(row.changes) === "{}")).toBe(true);

      expect((await caller().assistantRegistration.search({ query: "%%" })).clientMatches).toEqual([]);
      const selectedBeforeChange = await caller().assistantRegistration.preview({ client: { kind: "existing", id: concurrent[0]!.clientId }, patient: { kind: "existing", id: concurrent[0]!.patientId! } });
      await db.update(schema.clients).set({ phone: "+15550109999" }).where(eq(schema.clients.id, concurrent[0]!.clientId));
      await expect(caller().assistantRegistration.confirm({ id: selectedBeforeChange.id, acknowledgeMatches: false })).rejects.toMatchObject({ code: "CONFLICT" });
      await db.update(schema.clients).set({ phone: "+15550100000" }).where(eq(schema.clients.id, concurrent[0]!.clientId));

      const duplicates = await caller().assistantRegistration.preview(base);
      expect(duplicates.clientMatches.map(item => item.id)).toContain(concurrent[0]!.clientId);
      expect(duplicates.patientMatches.map(item => item.id)).toContain(concurrent[0]!.patientId);
      await expect(caller().assistantRegistration.confirm({ id: duplicates.id, acknowledgeMatches: false })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const existing = await caller().assistantRegistration.preview({ client: { kind: "existing", id: concurrent[0]!.clientId }, patient: { kind: "existing", id: concurrent[0]!.patientId! } });
      await expect(caller().assistantRegistration.confirm({ id: duplicates.id, acknowledgeMatches: true })).rejects.toMatchObject({ code: "CONFLICT" });
      const noNew = await caller().assistantRegistration.confirm({ id: existing.id, acknowledgeMatches: false });
      expect(noNew.clientId).toBe(concurrent[0]!.clientId);
      expect(noNew.patientId).toBe(concurrent[0]!.patientId);

      const duplicatesApproved = await caller().assistantRegistration.preview(base);
      const deliberateDuplicate = await caller().assistantRegistration.confirm({ id: duplicatesApproved.id, acknowledgeMatches: true });
      expect(deliberateDuplicate.clientId).not.toBe(concurrent[0]!.clientId);
      expect(deliberateDuplicate.patientId).not.toBe(concurrent[0]!.patientId);
      const clientOnly = await caller().assistantRegistration.preview({ client: { kind: "new", firstName: "Only", lastName: "Client" }, patient: { kind: "none" } });
      expect((await caller().assistantRegistration.confirm({ id: clientOnly.id, acknowledgeMatches: false })).patientId).toBeNull();

      const ukrainian = await caller().assistantRegistration.preview({ client: { kind: "new", firstName: "Олена", lastName: "Тестова" }, patient: { kind: "new", name: "Мокс", species: "canine" } });
      const ukrainianResult = await caller().assistantRegistration.confirm({ id: ukrainian.id, acknowledgeMatches: false });
      expect((await caller().assistantRegistration.search({ query: "олена" })).clientMatches.map(c => c.id)).toContain(ukrainianResult.clientId);
      expect((await caller().assistantRegistration.search({ query: "мокс" })).patientMatches.map(p => p.id)).toContain(ukrainianResult.patientId);

      const changing = { client: { kind: "new" as const, firstName: "Unique", lastName: "Before", phone: "" }, patient: { kind: "none" as const } };
      const stale = await caller().assistantRegistration.preview(changing);
      await db.insert(schema.clients).values({ practiceId: practice!.id, firstName: "Unique", lastName: "Before" });
      await expect(caller().assistantRegistration.confirm({ id: stale.id, acknowledgeMatches: true })).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await db.select().from(schema.clients).where(and(eq(schema.clients.practiceId, practice!.id), eq(schema.clients.firstName, "Unique"))))).toHaveLength(1);

      const badLink = await db.insert(schema.clients).values({ practiceId: practice!.id, firstName: "Different", lastName: "Owner" }).returning();
      await expect(caller().assistantRegistration.preview({ client: { kind: "existing", id: badLink[0]!.id }, patient: { kind: "existing", id: concurrent[0]!.patientId! } })).rejects.toMatchObject({ code: "BAD_REQUEST" });

      const rollback = await caller().assistantRegistration.preview({ client: { kind: "new", firstName: "Rollback", lastName: "Owner" }, patient: { kind: "new", name: "RollbackPet", species: "canine" } });
      await fixture.owner.unsafe(`create or replace function test_reject_assistant_pet() returns trigger language plpgsql as $$ begin if NEW.name = 'RollbackPet' then raise exception 'test failure'; end if; return NEW; end $$`);
      await fixture.owner.unsafe(`create trigger test_reject_assistant_pet before insert on patients for each row execute function test_reject_assistant_pet()`);
      const beforeHooks = webhook.mock.calls.length;
      const failure = await caller().assistantRegistration.confirm({ id: rollback.id, acknowledgeMatches: false }).catch(error => error);
      expect(failure.code).toBe("INTERNAL_SERVER_ERROR");
      expect(failure.message).not.toContain("Rollback");
      expect((await db.select().from(schema.clients).where(and(eq(schema.clients.practiceId, practice!.id), eq(schema.clients.firstName, "Rollback"))))).toHaveLength(0);
      expect(webhook.mock.calls.length).toBe(beforeHooks);
      await fixture.owner.unsafe(`drop trigger test_reject_assistant_pet on patients`);
      const recovered = await caller().assistantRegistration.confirm({ id: rollback.id, acknowledgeMatches: false });
      expect(recovered.patientId).toBeTruthy();

      const reg = caller().assistantRegistration;
      const cats = [];
      for (const firstName of ["Ada", "Eva"]) {
        const plan = await reg.preview({
          client: { kind: "new", firstName, lastName: "Example", phone: "+15550100555" },
          patient: { kind: "new", name: "Barsik", species: "feline" },
        });
        cats.push(await reg.confirm({ id: plan.id, acknowledgeMatches: true }));
      }
      const matches = await reg.search({ query: "Barsik" });
      expect(matches.patientMatches.map(row => row.id).sort()).toEqual(cats.map(cat => cat.patientId).sort());
      const puppy = {
        client: { kind: "existing" as const, id: cats[1]!.clientId },
        patient: { kind: "new" as const, name: "PuppyExample", species: "canine" as const },
      };
      const cancelled = await reg.preview(puppy);
      await reg.discard({ id: cancelled.id });
      expect((await reg.search({ query: "PuppyExample" })).patientMatches).toHaveLength(0);
      const stalePuppy = await reg.preview(puppy);
      await db.update(schema.clients).set({ firstName: "Eva Updated" }).where(eq(schema.clients.id, puppy.client.id));
      await expect(reg.confirm({ id: stalePuppy.id, acknowledgeMatches: true })).rejects.toMatchObject({ code: "CONFLICT" });
      const fresh = await reg.preview(puppy);
      const added = await reg.confirm({ id: fresh.id, acknowledgeMatches: true });
      expect(added.clientId).toBe(puppy.client.id);
      expect(added.patientId).not.toBe(cats[1]!.patientId);
      expect((await reg.search({ query: "PuppyExample" })).patientMatches).toHaveLength(1);

      const expired = await caller().assistantRegistration.preview({ client: { kind: "new", firstName: "Expired", lastName: "Draft" }, patient: { kind: "none" } });
      await db.update(schema.assistantRegistrationDrafts).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.assistantRegistrationDrafts.id, expired.id));
      await expect(caller().assistantRegistration.confirm({ id: expired.id, acknowledgeMatches: false })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await withSystem(fixture.db, tx => purgeExpiredAssistantRegistrations(tx))).toBeGreaterThanOrEqual(1);
      expect((await db.select().from(schema.assistantRegistrationDrafts).where(eq(schema.assistantRegistrationDrafts.id, preview.id)))).toHaveLength(1);
    } finally { process.env.DATABASE_URL = originalUrl; await fixture.close(); }
  }, 300_000);
});
