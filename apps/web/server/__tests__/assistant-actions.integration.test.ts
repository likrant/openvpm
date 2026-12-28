import { it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "../../../../packages/db/schema/index";
import type { TRPCContext } from "../trpc";

const webhook = vi.hoisted(() => vi.fn());
vi.mock("@/lib/webhook-dispatcher", () => ({ dispatchWebhookEvent: webhook }));
it.skipIf(process.env.ASSISTANT_ARTIFACT_TEST !== "1")(
  "executes only current reviews and recovers receipts without replay",
  async () => {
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
      const client = await draft("client.create"),
        patient = await draft("patient.create");
      await owner`insert into assistant_task_dependencies(practice_id,thread_id,task_id,depends_on_task_id,dependency_type,input_key,output_key) values(${scope},${threadId},${patient.taskId},${client.taskId},'data','clientId','clientId')`;
      const cmd = {
        kind: "client.create" as const,
        values: { firstName: "Synthetic", lastName: "Sample" },
      };
      const yes = { reviewed: true as const, acknowledgeMatches: false };
      const first = await api.preview({ ...client, command: cmd });
      const approve = { ...first.ticket, ...yes };
      await owner`update users set role='front_desk' where id=${user.id}`;
      await expect(api.confirm(approve)).rejects.toThrow();
      await owner`update users set role='admin' where id=${user.id}`;
      await owner`update assistant_events set content='Correction' where id=${event}`;
      await expect(api.confirm(approve)).rejects.toThrow();
      const second = await api.preview({ ...client, command: cmd });
      const request = { ...second.ticket, ...yes };
      await expect(api.confirm(approve)).rejects.toThrow();
      // Force a failure after the native insert, before the receipt can commit.
      await owner`alter table assistant_operations add constraint synthetic_crash check(status <> 'completed')`;
      await expect(api.confirm(request)).rejects.toThrow();
      expect(
        await owner`select id from clients where practice_id=${scope}`,
      ).toHaveLength(0);
      expect(webhook).not.toHaveBeenCalled();
      expect(await api.reconcile(second.ticket)).toEqual({
        status: "uncommitted",
      });
      await owner`alter table assistant_operations drop constraint synthetic_crash`;
      const [a, b] = await Promise.all([
        api.confirm(request),
        api.confirm(request),
      ]);
      expect(a).toEqual(b);
      expect(a.status).toBe("completed");
      expect(await api.status(second.ticket)).toEqual(a);
      expect(await api.reconcile(second.ticket)).toEqual(a);
      await expect(
        api.confirm({ ...request, hash: "0".repeat(64) }),
      ).rejects.toThrow();
      expect(webhook).toHaveBeenCalledTimes(1);
      expect(
        await owner`select attempt_count from assistant_operations where task_id=${client.taskId}`,
      ).toEqual([{ attempt_count: 1 }]);
      const clientId = a.entityId!;
      const duplicate = await draft("client.create");
      const preview = await api.preview({ ...duplicate, command: cmd });
      expect(preview.domain.matches).toHaveLength(1);
      await expect(
        api.confirm({ ...preview.ticket, ...yes }),
      ).rejects.toThrow();
      const select = await draft("client.find");
      const ownerChoice = await api.preview({
        ...select,
        command: { kind: "client.find", clientId },
      });
      expect(
        await api.confirm({ ...ownerChoice.ticket, ...yes }),
      ).toMatchObject({ entityId: clientId, entityType: "client" });
      await expect(
        api.preview({ ...select, command: { kind: "client.find", clientId } }),
      ).rejects.toThrow();
      const values = { clientId, name: "Sample", species: "canine" as const };
      const command = { kind: "patient.create" as const, values };
      await expect(
        api.preview({
          ...patient,
          command: {
            ...command,
            values: { ...values, clientId: randomUUID() },
          },
        }),
      ).rejects.toThrow();
      const pet = await api.preview({ ...patient, command });
      let race: Promise<void> | undefined;
      await drizzle(owner).transaction(async (tx) => {
        await tx.execute(
          sql`update clients set first_name='Native' where id=${clientId}`,
        );
        race = expect(api.confirm({ ...pet.ticket, ...yes })).rejects.toThrow();
        await expect
          .poll(
            async () =>
              (
                await tx.execute<{ n: number }>(
                  sql`select count(*)::int as n from pg_stat_activity where datname=current_database() and pg_backend_pid()=any(pg_blocking_pids(pid))`,
                )
              )[0]?.n,
            { timeout: 5000 },
          )
          .toBeGreaterThan(0);
      });
      await race;
      expect(
        await owner`select id from patients where practice_id=${scope}`,
      ).toHaveLength(0);
      const fresh = await api.preview({ ...patient, command });
      const done = await api.confirm({ ...fresh.ticket, ...yes });
      expect(done.result).toMatchObject({ clientId, patientId: done.entityId });
      // Simulate recovery of a previously interrupted operation without trusted proof.
      await owner`update assistant_operations set status='executing',entity_id=null,result=null where task_id=${patient.taskId}`;
      await owner`update assistant_tasks set status='executing',output=null where id=${patient.taskId}`;
      expect(await api.unresolved({ threadId })).toHaveLength(1);
      expect(await api.reconcile(fresh.ticket)).toMatchObject({
        status: "reconciling",
      });
      expect(await api.confirm({ ...fresh.ticket, ...yes })).toMatchObject({
        status: "reconciling",
      });
      await owner`update assistant_operations set entity_id=${done.entityId} where task_id=${patient.taskId}`;
      expect(await api.reconcile(fresh.ticket)).toEqual(done);
      expect(
        await owner`select id from patients where practice_id=${scope}`,
      ).toHaveLength(1);
      expect(webhook).toHaveBeenCalledTimes(2);
      const selection = await draft("patient.find");
      await expect(
        api.preview({
          ...selection,
          command: { kind: "patient.find", patientId: randomUUID() },
        }),
      ).rejects.toThrow();
      const found = await api.preview({
        ...selection,
        command: { kind: "patient.find", patientId: done.entityId! },
      });
      expect(await api.confirm({ ...found.ticket, ...yes })).toMatchObject({
        result: { patientId: done.entityId, clientId },
      });
      const audit =
        await owner`select event_type from assistant_events where task_id=${client.taskId} order by sequence`;
      expect(audit.map((e) => e.event_type)).toEqual([
        "task.approved",
        "task.completed",
      ]);
    } finally {
      await Promise.all([app.end(), owner.end()]);
      vi.unstubAllEnvs();
    }
  },
);
