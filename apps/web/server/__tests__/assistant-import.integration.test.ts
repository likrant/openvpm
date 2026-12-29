import { it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withSystem } from "@/lib/tenant-db";
import {
  reserveArtifact,
  readArtifact,
  cleanupArtifact,
} from "../assistant-artifacts";
import { readPrimaryObject } from "@/lib/s3";
import postgres from "postgres";
import * as schema from "../../../../packages/db/schema/index";
import type { TRPCContext } from "../trpc";

const webhook = vi.hoisted(() => vi.fn());
vi.mock("@/lib/webhook-dispatcher", () => ({ dispatchWebhookEvent: webhook }));
it
  .skipIf(process.env.ASSISTANT_ARTIFACT_TEST !== "1")
  .each(
    process.env.ASSISTANT_S3_TEST === "1"
      ? ["filesystem", "s3"]
      : ["filesystem"],
  )(
  "imports independent reviewed originals and retains chart receipts after staging expires with %s",
  async (provider) => {
    const options = {
      host: "127.0.0.1",
      port: 64807,
      database: "artifacts_test",
    };
    const owner = postgres({
      ...options,
      user: "postgres",
      password: process.env.POSTGRES_PASSWORD,
    });
    const app = postgres({
      ...options,
      user: "openpims_app",
      password: process.env.OPENPIMS_APP_DB_PASSWORD,
    });
    const db = drizzle(app, { schema });
    const user = {
      id: randomUUID(),
      email: randomUUID() + "@example.invalid",
      practiceId: randomUUID(),
      name: "Synthetic",
      role: "admin",
    };
    vi.stubEnv(
      "DATABASE_URL",
      "postgres://openpims_app:" +
        process.env.OPENPIMS_APP_DB_PASSWORD +
        "@127.0.0.1:64807/artifacts_test",
    );
    const root = await mkdtemp(join(tmpdir(), "assistant-import-"));
    vi.stubEnv("FILE_STORAGE_PROVIDER", provider).stubEnv(
      "FILE_STORAGE_PATH",
      root,
    );
    if (provider === "s3")
      vi.stubEnv("S3_ENDPOINT", "http://127.0.0.1:64808")
        .stubEnv("S3_BUCKET", "synthetic")
        .stubEnv("S3_ACCESS_KEY", "synthetic")
        .stubEnv("S3_SECRET_KEY", "synthetic-secret");
    try {
      const scope = user.practiceId,
        threadId = randomUUID(),
        event = randomUUID();
      await owner`insert into practices(id,name,subscription_tier) values(${scope},'Synthetic','enterprise')`;
      await owner`insert into users(id,practice_id,email,name,password_hash,role) values(${user.id},${scope},${user.email},'Synthetic','unused','admin')`;
      await owner`insert into assistant_threads(id,practice_id,created_by,language,expires_at) values(${threadId},${scope},${user.id},'uk',now()+interval '1 hour')`;
      await owner`insert into assistant_events(id,practice_id,thread_id,actor_id,actor_type,event_type,sequence,content,expires_at) values(${event},${scope},${threadId},${user.id},'user','message.received',1,'Synthetic Sample',now()+interval '1 hour')`;
      async function draft(kind: string) {
        const taskId = randomUUID();
        await owner`insert into assistant_tasks(id,practice_id,thread_id,created_by,origin_event_id,kind,title,expires_at) values(${taskId},${scope},${threadId},${user.id},${event},${kind},'Sample',now()+interval '1 hour')`;
        await owner`insert into assistant_task_sources(practice_id,thread_id,task_id,task_revision,event_id,source_role) values(${scope},${threadId},${taskId},1,${event},'primary')`;
        return { taskId, threadId, revision: 1 };
      }
      const { assistantActionsRouter } =
        await import("../routers/assistant-actions");
      const api = assistantActionsRouter.createCaller({
        db,
        session: { user, expires: "2099-01-01" },
      } as TRPCContext);
      const yes = { reviewed: true as const, acknowledgeMatches: false };
      const client = await api.preview({
        ...(await draft("client.create")),
        command: {
          kind: "client.create",
          values: { firstName: "Synthetic", lastName: "Sample" },
        },
      });
      const clientId = (await api.confirm({ ...client.ticket, ...yes }))
        .entityId!;
      const patient = await api.preview({
        ...(await draft("patient.create")),
        command: {
          kind: "patient.create",
          values: { clientId, name: "Sample", species: "canine" },
        },
      });
      const patientId = (await api.confirm({ ...patient.ticket, ...yes }))
        .entityId!;
      const { patientsRouter } = await import("../routers/patients");
      const native = patientsRouter.createCaller({
        db,
        session: { user, expires: "2099-01-01" },
      } as TRPCContext);
      const alias = await native.create({
        clientId,
        name: "Duplicate",
        species: "canine",
      });
      const pair = { keepId: patientId, mergeId: alias.id };
      await native.previewMerge(pair);
      await native.merge({
        ...pair,
        operationId: randomUUID(),
        reason: "Synthetic duplicate registration",
      });
      const ctx = { db, user, practiceId: scope };
      async function stage(
        ordinal: number,
        bytes: Buffer,
        mimeType: "application/pdf" | "image/png" = "application/pdf",
      ) {
        const row = await reserveArtifact(ctx, {
          threadId,
          eventId: event,
          ordinal,
          mimeType,
          sizeBytes: bytes.length,
          checksumSha256: createHash("sha256").update(bytes).digest("hex"),
        });
        await readArtifact(ctx, threadId, row.id, bytes);
        return row.id;
      }
      async function link(id: string) {
        const task = await draft("laboratory.import");
        await owner`update assistant_task_sources set artifact_id=${id},disposition='undecided' where task_id=${task.taskId}`;
        return task;
      }
      const command = (artifactId: string, value: string) => ({
        kind: "laboratory.import" as const,
        plan: {
          patientId,
          language: "uk" as const,
          title: "Synthetic",
          sourceDate: "2020",
          destination: "lab_results" as const,
          findings: [
            {
              label: "Sample",
              value,
              unit: "",
              reference: "Synthetic range",
              page: 1,
            },
          ],
          uncertainty: "",
        },
        use: { disposition: "attach" as const, artifactId },
      });
      const pdf = Buffer.from("%PDF-1.4\n%%EOF");
      const a = await stage(1, pdf),
        b = await stage(2, Buffer.from("%PDF-1.5\n%%EOF"));
      const one = await link(a),
        two = await link(b);
      await expect(
        api.preview({ ...one, command: command(b, "A") }),
      ).rejects.toThrow();
      // A partially transcribed report must not silently discard individual rows.
      const partial = command(a, "A");
      partial.plan.findings.push({ ...partial.plan.findings[0]!, value: "" });
      await expect(api.preview({ ...one, command: partial })).rejects.toThrow();
      const first = await api.preview({ ...one, command: command(a, "A") });
      const request = { ...first.ticket, ...yes };
      await expect(api.confirm(request)).rejects.toThrow();
      await api.reserveImport(request);
      await owner`alter table assistant_operations add constraint synthetic_interrupt check(operation_type <> 'document.upload') not valid`;
      await expect(api.confirm(request)).rejects.toThrow();
      expect(
        await owner`select storage_status from files where practice_id=${scope}`,
      ).toMatchObject([{ storage_status: "pending_upload" }]);
      expect(
        await owner`select id from clinical_notes where patient_id=${patientId}`,
      ).toHaveLength(0);
      await owner`alter table assistant_operations drop constraint synthetic_interrupt`;
      await api.reserveImport(request);
      const saved = await api.confirm(request);
      await owner`update assistant_operations set status='executing',result=null,entity_id=null where task_id=${request.taskId} and sequence=1`;
      await owner`update assistant_tasks set status='executing',output=null where id=${request.taskId}`;
      expect(
        await api.reconcile({
          threadId,
          taskId: request.taskId,
          revision: 1,
          key: request.key,
          hash: request.hash,
        }),
      ).toEqual(saved);

      expect(await api.confirm(request)).toEqual(saved);
      const second = await api.preview({ ...two, command: command(b, "B") });
      const next = { ...second.ticket, ...yes };
      await api.reserveImport(next);
      await api.confirm(next);
      const receipts =
        await owner`select file_id,task_id from assistant_task_sources where thread_id=${threadId} and disposition='attach'`;
      expect(new Set(receipts.map((r) => r.file_id)).size).toBe(2);
      const fileId = receipts.find((r) => r.task_id === one.taskId)!
        .file_id as string;
      const ref = await draft("document.attach");
      const reference = {
        kind: "document.attach" as const,
        plan: {
          ...command(a, "").plan,
          destination: "medical_record" as const,
          findings: [],
        },
        use: { disposition: "reference" as const, fileId },
      };
      await expect(
        api.preview({
          ...ref,
          command: {
            ...reference,
            use: { ...reference.use, fileId: randomUUID() },
          },
        }),
      ).rejects.toThrow();
      const another = await api.preview({
        ...(await draft("patient.create")),
        command: {
          kind: "patient.create",
          values: { clientId, name: "Second", species: "canine" },
        },
      });
      const otherId = (await api.confirm({ ...another.ticket, ...yes }))
        .entityId!;
      await expect(
        api.preview({
          ...ref,
          command: {
            ...reference,
            plan: { ...reference.plan, patientId: otherId },
          },
        }),
      ).rejects.toThrow();
      const duplicate = await link(a);
      await expect(
        api.preview({ ...duplicate, command: command(a, "D") }),
      ).rejects.toThrow();
      const { assistantPlannerRouter } =
        await import("../routers/assistant-planner");
      const planner = assistantPlannerRouter.createCaller({
        db,
        session: { user, expires: "2099-01-01" },
      } as TRPCContext);
      await planner.decide({
        ...duplicate,
        status: "draft",
        threadRevision: (await planner.get({ threadId })).revision,
        decision: "withdraw",
      });
      const existing = await api.preview({ ...ref, command: reference });
      expect(
        (await api.confirm({ ...existing.ticket, ...yes })).result,
      ).toMatchObject({ fileId });
      const image = await stage(
        3,
        Buffer.from("89504e470d0a1a0a00000000", "hex"),
        "image/png",
      );
      const replaced = await link(image);
      const old = await api.preview({
        ...replaced,
        command: command(image, "C"),
      });
      await api.reserveImport({ ...old.ticket, ...yes });
      await owner`update assistant_task_sources set artifact_id=${b} where task_id=${replaced.taskId}`;
      await expect(
        api.reserveImport({ ...old.ticket, ...yes }),
      ).rejects.toThrow();
      await planner.decide({
        ...replaced,
        status: "ready",
        threadRevision: (await planner.get({ threadId })).revision,
        decision: "withdraw",
      });
      expect(
        await owner`select id from files where practice_id=${scope} and storage_status='cleanup_pending'`,
      ).toHaveLength(1);
      await expect(api.confirm({ ...old.ticket, ...yes })).rejects.toThrow();
      const abandoned = await link(image);
      const pending = await api.preview({
        ...abandoned,
        command: command(image, "E"),
      });
      await api.reserveImport({ ...pending.ticket, ...yes });
      await owner`update assistant_tasks set expires_at=now()-interval '1 minute' where id=${abandoned.taskId}`;
      const { purgeExpiredAssistantRegistrations } =
        await import("@/lib/assistant/retention");
      await withSystem(db, (tx) => purgeExpiredAssistantRegistrations(tx));
      expect(
        await owner`select id from files where practice_id=${scope} and storage_status='pending_upload'`,
      ).toHaveLength(0);

      await owner`update assistant_artifacts set expires_at=now()-interval '1 minute' where thread_id=${threadId}`;
      for (let i = 0; i < 3; i++) await withSystem(db, cleanupArtifact);
      expect(
        await owner`select id from assistant_artifacts where thread_id=${threadId} and deleted_at is null`,
      ).toHaveLength(0);
      await expect(readArtifact(ctx, threadId, a)).rejects.toThrow();
      const [manifest] =
        await owner`select file_key from files where id=${fileId} and storage_status='available'`;
      async function verifyOriginal() {
        const result = await readPrimaryObject(manifest!.file_key, {
          maxBytes: 100,
        });
        if (result.status !== "available") throw Error("Missing original");
        expect(Buffer.from(result.body)).toEqual(pdf);
      }
      await verifyOriginal();
      const colleague = randomUUID();
      await owner`insert into users(id,practice_id,email,name,password_hash,role) values(${colleague},${scope},${colleague + "@example.invalid"},'Other','unused','veterinarian')`;
      const { assistantDocumentsRouter } =
        await import("../routers/assistant-documents");
      const docs = assistantDocumentsRouter.createCaller({
        db,
        session: {
          user: { ...user, id: colleague, role: "veterinarian" },
          expires: "2099-01-01",
        },
      } as TRPCContext);
      expect(await withSystem(db, cleanupArtifact)).toBe("empty");
      expect(await api.confirm(request)).toEqual(saved);
      const reports = await docs.reports({ patientId });
      expect(reports).toHaveLength(3);
      expect(reports).toContainEqual(
        expect.objectContaining({
          fileId,
          noteId: saved.entityId,
          labIds: [expect.any(String)],
          references: [{ label: "Sample", reference: "Synthetic range" }],
          sourceDate: "2020",
        }),
      );
      await owner`update assistant_events set content='Synthetic A' where id=${event}`;
      const repeat = await api.preview({
        ...(await draft("laboratory.import")),
        command: { ...command(a, "A"), use: { disposition: "extract_only" } },
      });
      expect(repeat.repeat).toBe(true);
      await expect(api.confirm({ ...repeat.ticket, ...yes })).rejects.toThrow();
      expect(
        (
          await api.confirm({
            ...repeat.ticket,
            ...yes,
            acknowledgeMatches: true,
          })
        ).result,
      ).toMatchObject({ fileId: null });
      const { purgeExpiredAssistantChats } =
        await import("@/lib/assistant/retention");
      await owner`update assistant_threads set expires_at=now()-interval '1 minute' where id=${threadId}`;
      await owner`update assistant_operations set status='reconciling' where task_id=${one.taskId} and sequence=1`;
      await withSystem(db, (tx) => purgeExpiredAssistantChats(tx));
      expect(
        await owner`select content from assistant_events where id=${event}`,
      ).toEqual([{ content: "Synthetic A" }]);
      await owner`update assistant_operations set status='completed' where task_id=${one.taskId} and sequence=1`;
      for (let i = 0; i < 2; i++)
        await withSystem(db, (tx) => purgeExpiredAssistantChats(tx));
      await expect(planner.get({ threadId })).rejects.toThrow();
      expect(
        await owner`select content from assistant_events where id=${event}`,
      ).toEqual([{ content: null }]);
      expect(await docs.reports({ patientId })).toHaveLength(4);
      await verifyOriginal();
    } finally {
      await Promise.all([app.end(), owner.end()]);
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  },
);
