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
      // Same scan may have independent uses. Only the reviewed source changes.
      const scan = randomUUID();
      await owner`insert into assistant_artifacts(id,practice_id,thread_id,event_id,uploaded_by,ordinal,kind,storage_provider,storage_key,mime_type,size_bytes,checksum_sha256,storage_status,verified_at,expires_at)
        values(${scan},${scope},${threadId},${event},${user.id},1,'image','filesystem',${"assistant-staging/" + scan},'image/jpeg',512,${"a".repeat(64)},'available',now(),now()+interval '1 hour')`;
      await owner`update assistant_task_sources set artifact_id=${scan},disposition='undecided' where thread_id=${threadId}`;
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
      // Only fail new writes. Other integration cases may already have committed receipts.
      await owner`alter table assistant_operations add constraint synthetic_crash check(status <> 'completed') not valid`;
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
      expect(
        await owner`select disposition,file_id from assistant_task_sources where task_id=${client.taskId}`,
      ).toEqual([{ disposition: "extract_only", file_id: null }]);
      expect(
        await owner`select disposition,file_id from assistant_task_sources where task_id=${patient.taskId}`,
      ).toEqual([{ disposition: "undecided", file_id: null }]);
      expect(
        await owner`select client_id from assistant_tasks where id=${patient.taskId}`,
      ).toMatchObject([{ client_id: clientId }]);
      expect(
        await owner`select bound_revision from assistant_task_dependencies where task_id=${patient.taskId}`,
      ).toMatchObject([{ bound_revision: 1 }]);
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
      expect(
        await owner`select client_id,patient_id from assistant_threads where id=${threadId}`,
      ).toMatchObject([{ client_id: clientId, patient_id: done.entityId }]);
      expect(
        await owner`select client_id,patient_id from assistant_tasks where id=${duplicate.taskId}`,
      ).toMatchObject([{ client_id: null, patient_id: null }]);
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
      const patientId = done.entityId!;
      async function reviewAction(
        command: Parameters<typeof api.preview>[0]["command"],
      ) {
        const ref = await draft(command.kind);
        const preview = await api.preview({ ...ref, command });
        return { ...preview.ticket, ...yes };
      }
      const edit = await reviewAction({
        kind: "client.update",
        clientId,
        values: { lastName: "Reviewed" },
      });
      await api.confirm(edit);
      expect(
        await owner`select last_name from clients where id=${clientId}`,
      ).toMatchObject([{ last_name: "Reviewed" }]);
      const rename = await reviewAction({
        kind: "patient.update",
        patientId,
        values: { name: "Reviewed pet" },
      });
      await api.confirm(rename);
      expect(
        await owner`select name from patients where id=${patientId}`,
      ).toMatchObject([{ name: "Reviewed pet" }]);
      const locationId = randomUUID();
      await owner`insert into locations(id,practice_id,name,is_primary) values(${locationId},${scope},'Test clinic',true)`;
      const { appointmentsRouter } = await import("../routers/appointments");
      const schedule = appointmentsRouter.createCaller({
        db,
        session: { user, expires: "2099-01-01" },
      } as TRPCContext);
      const date = new Date(Date.now() + 7 * 86400000)
        .toISOString()
        .slice(0, 10);
      const [slot] = await schedule.availableSlots({
        date,
        durationMinutes: 30,
        locationId,
      });
      const booking = {
        kind: "appointment.create" as const,
        patientId,
        date,
        locationId,
        durationMinutes: 30,
        startTime: slot!.start.toISOString(),
        endTime: slot!.end.toISOString(),
      };
      const book = await reviewAction(booking),
        raceBooking = await reviewAction(booking);
      const calls = webhook.mock.calls.length;
      await owner`alter table assistant_operations add constraint synthetic_booking_crash check(status <> 'completed' or operation_type <> 'appointment.create') not valid`;
      await expect(api.confirm(book)).rejects.toThrow();
      expect(webhook).toHaveBeenCalledTimes(calls);
      expect(await schedule.listByPatient({ patientId })).toHaveLength(0);
      await owner`alter table assistant_operations drop constraint synthetic_booking_crash`;
      const receipt = await api.confirm(book);
      // Never use a matching slot as proof after a lost receipt.
      const ticket = {
        threadId,
        taskId: book.taskId,
        revision: 1,
        key: book.key,
        hash: book.hash,
      };
      await owner`update assistant_operations set status='executing',result=null,entity_id=null where task_id=${book.taskId}`;
      await owner`update assistant_tasks set status='executing',output=null where id=${book.taskId}`;
      expect(await api.reconcile(ticket)).toMatchObject({
        status: "reconciling",
      });
      expect(await api.confirm(book)).toMatchObject({ status: "reconciling" });
      await owner`update assistant_operations set entity_id=${receipt.entityId} where task_id=${book.taskId}`;
      expect(await api.reconcile(ticket)).toEqual(receipt);
      expect(await api.confirm(book)).toEqual(receipt);
      await expect(api.confirm(raceBooking)).rejects.toThrow();
      expect(webhook).toHaveBeenCalledTimes(calls + 1);
      expect(await schedule.listByPatient({ patientId })).toHaveLength(1);
      const appointmentId = receipt.entityId!;
      const start = {
        kind: "appointment.start" as const,
        patientId,
        appointmentId,
        status: "in_exam" as const,
      };
      await expect(reviewAction(start)).rejects.toThrow();
      await api.confirm(await reviewAction({ ...start, status: "checked_in" }));
      await api.confirm(await reviewAction(start));
      expect(await schedule.listByPatient({ patientId })).toMatchObject([
        { id: appointmentId, status: "in_exam" },
      ]);
      const soap = {
        kind: "soap.prepare" as const,
        patientId,
        appointmentId,
        expectedRevision: 0,
        subjective: "Synthetic sample",
        objective: "",
        assessment: "",
        plan: "",
      };
      const firstDraft = await reviewAction(soap);
      const staleDraft = await reviewAction({
        ...soap,
        subjective: "Outdated",
      });
      const savedNote = await api.confirm(firstDraft);
      expect(savedNote.entityType).toBe("soap_draft");
      await owner`update assistant_operations set status='executing',result=null,entity_id=null where task_id=${firstDraft.taskId} and sequence=1`;
      await owner`update assistant_tasks set status='executing',output=null where id=${firstDraft.taskId}`;
      const pendingDraft = {threadId, taskId:firstDraft.taskId, revision:1, key:firstDraft.key, hash:firstDraft.hash};
      expect(await api.reconcile(pendingDraft)).toEqual(savedNote);

      expect(await api.confirm(firstDraft)).toEqual(savedNote);
      await expect(api.confirm(staleDraft)).rejects.toThrow();
      // A newer chart edit must never be treated as proof of the previous revision.
      await owner`update soap_notes set revision=revision+1 where appointment_id=${appointmentId}`;
      await owner`update assistant_operations set status='executing',result=null,entity_id=null where task_id=${firstDraft.taskId} and sequence=1`;
      await owner`update assistant_tasks set status='executing',output=null where id=${firstDraft.taskId}`;
      expect(await api.reconcile(pendingDraft)).toMatchObject({status:"reconciling"});
      const rx = {
        kind: "prescription.create" as const,
        patientId,
        appointmentId,
        medicationName: "Synthetic test",
        frequency: "Test",
        dosage: "Synthetic",
        startDate: "2026-01-01",
      };
      await expect(reviewAction({ ...rx, dosage: "" })).rejects.toThrow();
      const approvedRx = await reviewAction(rx);
      await owner`insert into patient_allergies(patient_id,allergen) values(${patientId},${rx.medicationName})`;
      await expect(api.confirm(approvedRx)).rejects.toThrow();
      const warned = await reviewAction(rx);
      await expect(api.confirm(warned)).rejects.toThrow();
      const acknowledged = { ...warned, acknowledgeMatches: true };
      const savedRx = await api.confirm(acknowledged);
      expect(savedRx.entityType).toBe("prescription");
      await owner`update assistant_operations set status='executing',result=null,entity_id=null where task_id=${acknowledged.taskId} and sequence=1`;
      await owner`update assistant_tasks set status='executing',output=null where id=${acknowledged.taskId}`;
      expect(
        await api.reconcile({
          threadId,
          taskId: acknowledged.taskId,
          revision: 1,
          key: acknowledged.key,
          hash: acknowledged.hash,
        }),
      ).toEqual(savedRx);

      expect(await api.confirm(acknowledged)).toEqual(savedRx);
      const pendingRx = await api.preview({
        ...(await draft(rx.kind)),
        command: rx,
      });
      expect(pendingRx.clinical?.blockers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ status: "unresolved" }),
        ]),
      );
      expect(
        await owner`select payload->>'acknowledged' as ack from assistant_events where task_id=${warned.taskId} and event_type='task.approved'`,
      ).toEqual([{ ack: "true" }]);
      await owner`insert into visit_closeouts(practice_id,appointment_id,revision) values(${scope},${appointmentId},1)`;
      await expect(
        api.confirm({ ...pendingRx.ticket, ...yes, acknowledgeMatches: true }),
      ).rejects.toThrow();
      const another = await api.confirm(
        await reviewAction({
          kind: "patient.create",
          values: { clientId, name: "Second pet", species: "feline" },
        }),
      );
      const switched = another.entityId!;
      const pending = await draft("patient.update");
      await owner`update assistant_tasks set patient_id=${patientId},client_id=${clientId} where id=${pending.taskId}`;
      await owner`insert into assistant_task_dependencies(practice_id,thread_id,task_id,depends_on_task_id,dependency_type,input_key,output_key,bound_revision) values(${scope},${threadId},${pending.taskId},${patient.taskId},'data','patientId','patientId',1)`;
      await expect(
        api.preview({
          ...pending,
          command: {
            kind: "patient.update",
            patientId: switched,
            values: { name: "Wrong patient" },
          },
        }),
      ).rejects.toThrow();
      const old = await api.preview({
        ...pending,
        command: {
          kind: "patient.update",
          patientId,
          values: { name: "Not applied" },
        },
      });
      await owner`update patients set name='Native revision' where id=${patientId}`;
      await expect(api.confirm({ ...old.ticket, ...yes })).rejects.toThrow();
      expect(
        await owner`select name from patients where id=${patientId}`,
      ).toMatchObject([{ name: "Native revision" }]);
      await expect(
        reviewAction({ ...start, patientId: switched }),
      ).rejects.toThrow();
      expect(
        await owner`select patient_id,appointment_id from assistant_threads where id=${threadId}`,
      ).toMatchObject([{ patient_id: switched, appointment_id: null }]);
      expect(
        await owner`select status from assistant_tasks where id=${duplicate.taskId}`,
      ).toMatchObject([{ status: "ready" }]);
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
