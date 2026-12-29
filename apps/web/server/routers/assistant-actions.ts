import { isClinical } from "@/lib/assistant/clinical";
import { inspectClinical, commitClinical } from "../assistant-clinical";
import { isImport } from "@/lib/assistant/import-command";
import { inspectImport, commitImport } from "../assistant-import";
import { reserveOriginal } from "./assistant-documents";
import { retireReview } from "@/lib/assistant/retention";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  assistantTasks as tasks,
  assistantThreads as threads,
  assistantOperations as ops,
  assistantTaskSources as sources,
  assistantEvents as events,
  assistantTaskDependencies as edges,
  assistantArtifacts as files,
  users,
  auditLog,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import { lockedThread } from "../assistant-workspace";
import { dependencyInputs } from "../assistant-plan-graph";
import { publishIdentity } from "../assistant-identity";
import type { TRPCContext } from "../trpc";
import {
  command,
  inspectAction,
  executeAction,
  verifyResult,
  stale,
  type Command,
} from "../assistant-action-handlers";

const procedure = protectedProcedure
  .use(requireRole("admin", "veterinarian"))
  .use(requireFeature("agent"))
  .use(async ({ next }) => {
    const result = await next();
    if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR")
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Check operation status before retrying.",
      });
    return result;
  });
const uuid = z.string().uuid();
const ref = z
  .object({
    threadId: uuid,
    taskId: uuid,
    revision: z.number().int().positive(),
  })
  .strict();
const ticket = ref.extend({
  key: uuid,
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
const review = z
  .object({
    key: uuid,
    hash: z.string(),
    reviewer: uuid,
    matchesFound: z.boolean(),
    closeoutRevision: z.number().int().nonnegative().optional(),
    uploadKey: uuid.optional(),
    command,
    until: z.number(),
  })
  .strict();
type Task = typeof tasks.$inferSelect;
type Operation = typeof ops.$inferSelect;
type User = { id: string; role: string };
type Ref = z.infer<typeof ref>;
type Ticket = z.infer<typeof ticket>;

async function authorize(db: Database, scope: string, user: User) {
  const [staff] = await db
    .select({ role: users.role })
    .from(users)
    .where(
      and(
        eq(users.practiceId, scope),
        eq(users.id, user.id),
        isNull(users.deletedAt),
      ),
    )
    .for("share");
  if (!staff || staff.role !== user.role)
    throw new TRPCError({ code: "FORBIDDEN" });
}
async function load(db: Database, scope: string, user: User, r: Ref) {
  await authorize(db, scope, user);
  const [task] = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.practiceId, scope),
        eq(tasks.threadId, r.threadId),
        eq(tasks.id, r.taskId),
        eq(tasks.createdBy, user.id),
        eq(tasks.revision, r.revision),
        eq(tasks.schemaVersion, 1),
      ),
    )
    .for("update");
  if (!task) stale();
  return task;
}
function effect(task: Task) {
  return and(
    eq(ops.practiceId, task.practiceId),
    eq(ops.threadId, task.threadId),
    eq(ops.taskId, task.id),
    eq(ops.taskRevision, task.revision),
    eq(ops.sequence, 1),
  );
}
async function existing(db: Database, task: Task) {
  const [row] = await db.select().from(ops).where(effect(task)).for("update");
  return row;
}
function checkTicket(task: Task, t: Ticket, user: User, op?: Operation) {
  const parsed = review.safeParse(task.expectedVersion);
  if (!parsed.success) stale();
  const v = parsed.data;
  if (
    v.key !== t.key ||
    v.hash !== t.hash ||
    v.reviewer !== user.id ||
    v.command.kind !== task.kind
  )
    stale();
  if (
    op &&
    (op.idempotencyKey !== v.key ||
      op.requestHash !== v.hash ||
      op.executedBy !== user.id ||
      op.operationType !== task.kind ||
      task.approvedBy !== user.id ||
      task.approvedRevision !== task.revision)
  )
    stale();
  return v;
}
async function inspect(
  db: Database,
  task: Task,
  c: Command,
  user: User,
  key: string,
  session: TRPCContext["session"],
  uploadKey?: string,
) {
  if (
    c.kind !== task.kind ||
    z.object({ deferred: z.boolean().optional() }).parse(task.validation ?? {})
      .deferred ||
    !task.expiresAt ||
    task.expiresAt <= new Date() ||
    !["draft", "needs_input", "blocked", "ready"].includes(task.status)
  )
    stale();
  const evidence = await db
    .select({
      source: sources,
      expiry: events.expiresAt,
      text: events.content,
      payload: events.payload,
    })
    .from(sources)
    .innerJoin(events, eq(events.id, sources.eventId))
    .where(
      and(
        eq(sources.threadId, task.threadId),
        eq(sources.taskId, task.id),
        eq(sources.taskRevision, task.revision),
        eq(events.threadId, task.threadId),
      ),
    )
    .orderBy(sources.id)
    .for("share");
  if (
    !evidence.length ||
    evidence.some((e) => !e.expiry || e.expiry <= new Date())
  )
    stale();
  const ids = [
    ...new Set(
      evidence.flatMap(({ source }) =>
        source.artifactId ? [source.artifactId] : [],
      ),
    ),
  ];
  const attachments = ids.length
    ? await db
        .select({
          id: files.id,
          eventId: files.eventId,
          version: files.objectVersionId,
          checksum: files.checksumSha256,
          verified: files.verifiedAt,
          expires: files.expiresAt,
        })
        .from(files)
        .where(
          and(
            eq(files.threadId, task.threadId),
            eq(files.uploadedBy, user.id),
            inArray(files.id, ids),
            eq(files.storageStatus, "available"),
            gt(files.expiresAt, new Date()),
          ),
        )
        .orderBy(files.id)
        .for("update")
    : [];
  if (attachments.length !== ids.length) stale();
  for (const { source } of evidence)
    if (
      source.artifactId &&
      !attachments.some(
        (a) =>
          a.id === source.artifactId &&
          a.eventId === source.eventId &&
          a.verified &&
          a.checksum,
      )
    )
      stale();
  const dependencies = await db
    .select({
      edge: edges,
      revision: tasks.revision,
      status: tasks.status,
      output: tasks.output,
    })
    .from(edges)
    .innerJoin(tasks, eq(tasks.id, edges.dependsOnTaskId))
    .where(and(eq(edges.threadId, task.threadId), eq(edges.taskId, task.id)))
    .orderBy(edges.dependsOnTaskId, edges.inputKey);
  for (const d of dependencies) {
    if (d.edge.dependencyType === "optional") continue;
    if (
      d.status !== "completed" ||
      (d.edge.boundRevision !== null && d.edge.boundRevision !== d.revision)
    )
      stale();
    if (d.edge.boundRevision === null) {
      await db
        .update(edges)
        .set({ boundRevision: d.revision })
        .where(
          and(
            eq(edges.taskId, task.id),
            eq(edges.dependsOnTaskId, d.edge.dependsOnTaskId),
            d.edge.inputKey
              ? eq(edges.inputKey, d.edge.inputKey)
              : isNull(edges.inputKey),
          ),
        );
      d.edge.boundRevision = d.revision;
    }
  }
  const inputs = await dependencyInputs(db, task);
  if (task.clientId && inputs.clientId && task.clientId !== inputs.clientId)
    stale();
  const domain = await inspectAction(
    db,
    task.practiceId,
    c,
    session,
    inputs.clientId,
  );
  if (inputs.patientId && domain.selected?.id !== inputs.patientId) stale();
  if (inputs.appointmentId && domain.visit?.id !== inputs.appointmentId)
    stale();
  if (task.appointmentId && domain.visit?.id !== task.appointmentId) stale();
  if (task.clientId && domain.owner?.id !== task.clientId) stale();
  if (task.patientId && domain.selected?.id !== task.patientId) stale();
  const document = isImport(c)
    ? await inspectImport(
        db,
        task,
        c,
        evidence.map((e) => e.source),
        uploadKey,
      )
    : undefined;
  const clinical = isClinical(c)
    ? await inspectClinical({ db, session }, task.practiceId, c)
    : undefined;
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        key,
        reviewer: user.id,
        role: user.role,
        scope: task.practiceId,
        id: task.id,
        revision: task.revision,
        kind: task.kind,
        input: task.input,
        validation: task.validation,
        client: task.clientId,
        patient: task.patientId,
        appointment: task.appointmentId,
        c,
        evidence,
        attachments,
        clinical,
        document: document?.summary,
        dependencies,
        domain,
      }),
    )
    .digest("hex");
  return { domain, hash, document, clinical };
}
async function log(
  db: Database,
  task: Task,
  action: string,
  payload?: Record<string, unknown>,
) {
  if (action !== "preview") {
    const [last] = await db
      .select({ n: sql<number>`coalesce(max(${events.sequence}),0)` })
      .from(events)
      .where(eq(events.threadId, task.threadId));
    await db.insert(events).values({
      practiceId: task.practiceId,
      threadId: task.threadId,
      taskId: task.id,
      taskRevision: task.revision,
      sequence: (last?.n ?? 0) + 1,
      actorType: "user",
      actorId: task.createdBy,
      eventType: "task." + action,
      payload,
      expiresAt: task.expiresAt,
    });
  }
  await db.insert(auditLog).values({
    practiceId: task.practiceId,
    userId: task.createdBy,
    entityType: "assistant_task",
    entityId: task.id,
    action,
    changes: { revision: task.revision, kind: task.kind },
  });
  await db
    .update(threads)
    .set({ revision: sql`${threads.revision}+1`, updatedAt: new Date() })
    .where(eq(threads.id, task.threadId));
}
function receipt(op: Operation) {
  return {
    status: op.status,
    key: op.idempotencyKey,
    entityType: op.status === "completed" ? op.entityType : null,
    entityId: op.status === "completed" ? op.entityId : null,
    result: op.status === "completed" ? op.result : null,
  };
}
async function finish(
  db: Database,
  task: Task,
  op: Operation,
  c: Command,
  id: string,
) {
  const verified = await verifyResult(db, task.practiceId, c, id);
  return complete(db, task, op, verified, verified.result);
}
async function complete(
  db: Database,
  task: Task,
  op: Operation,
  verified: { entityType: string; entityId: string; result: unknown },
  ids: unknown,
) {
  if (op.entityType && verified.entityType !== op.entityType) stale();
  const now = new Date();
  const [done] = await db
    .update(ops)
    .set({ ...verified, status: "completed", completedAt: now, updatedAt: now })
    .where(and(eq(ops.id, op.id), eq(ops.status, op.status)))
    .returning();
  if (!done) stale();
  const identity = await publishIdentity(db, task, ids);
  const [saved] = await db
    .update(tasks)
    .set({
      ...identity,
      status: "completed",
      output: verified.result,
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(tasks.id, task.id),
        eq(tasks.revision, task.revision),
        eq(tasks.approvedRevision, task.revision),
        eq(tasks.approvedBy, op.executedBy),
        inArray(tasks.status, ["executing", "reconciling"]),
      ),
    )
    .returning({ id: tasks.id });
  if (!saved) stale();
  await log(db, task, "completed");
  return receipt(done);
}

export const assistantActionsRouter = createRouter({
  preview: procedure
    .input(
      ref.extend({
        command,
        expectedStatus: z.string().optional(),
        threadRevision: z.number().int().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const task = await load(db, t.practiceId, ctx.user, input);
        if (
          (input.expectedStatus !== undefined &&
            input.expectedStatus !== task.status) ||
          (input.threadRevision !== undefined &&
            input.threadRevision !== t.revision)
        )
          stale();
        if (await existing(db, task)) stale();
        const key = randomUUID();
        await retireReview(db, t.practiceId, task.expectedVersion);
        const uploadKey =
          isImport(input.command) && input.command.use.disposition === "attach"
            ? randomUUID()
            : undefined;
        const { domain, hash, document, clinical } = await inspect(
          db,
          task,
          input.command,
          ctx.user,
          key,
          ctx.session,
          uploadKey,
        );
        const until = Math.min(
          task.expiresAt!.getTime(),
          Date.now() + 10 * 60000,
        );
        const expectedVersion = review.parse({
          command: input.command,
          key,
          hash,
          closeoutRevision: clinical?.closeoutRevision,
          reviewer: ctx.user.id,
          matchesFound:
            !!clinical?.warnings.length ||
            domain.matches.length > 0 ||
            !!document?.summary.repeat,
          uploadKey,
          until,
        });
        await db
          .update(tasks)
          .set({ expectedVersion, status: "ready", updatedAt: new Date() })
          .where(eq(tasks.id, task.id));
        await log(db, task, "preview");
        return {
          domain,
          until,
          clinical,
          repeat: !!document?.summary.repeat,
          referenceName: document?.summary.reference?.name,
          command: input.command,
          ticket: {
            threadId: t.id,
            taskId: task.id,
            revision: task.revision,
            key,
            hash,
          },
        };
      }),
    ),
  // Commit a pending manifest before the first external write. A retry
  // checks the same review and uses the same managed storage key.
  reserveImport: procedure
    .input(
      ticket.extend({
        reviewed: z.literal(true),
        acknowledgeMatches: z.boolean(),
      }),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const task = await load(db, t.practiceId, ctx.user, input);
        const op = await existing(db, task);
        const v = checkTicket(task, input, ctx.user, op);
        if (
          !isImport(v.command) ||
          v.command.use.disposition !== "attach" ||
          !v.uploadKey ||
          (v.matchesFound && !input.acknowledgeMatches)
        )
          stale();
        if (op) return;
        if (task.status !== "ready" || v.until <= Date.now()) stale();
        const check = await inspect(
          db,
          task,
          v.command,
          ctx.user,
          v.key,
          ctx.session,
          v.uploadKey,
        );
        if (check.hash !== v.hash || !check.document) stale();
        await reserveOriginal(
          db,
          t.practiceId,
          ctx.user.id,
          v.uploadKey,
          check.document.reviewed,
        );
      }),
    ),
  confirm: procedure
    .input(
      ticket.extend({
        reviewed: z.literal(true),
        acknowledgeMatches: z.boolean(),
      }),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const task = await load(db, t.practiceId, ctx.user, input);
        const op = await existing(db, task);
        const v = checkTicket(task, input, ctx.user, op);
        if (v.matchesFound && !input.acknowledgeMatches) stale();
        if (op) return receipt(op);
        if (task.status !== "ready" || v.until <= Date.now()) stale();
        const check = await inspect(
          db,
          task,
          v.command,
          ctx.user,
          v.key,
          ctx.session,
          v.uploadKey,
        );
        if (
          check.hash !== v.hash ||
          (check.domain.matches.length && !input.acknowledgeMatches)
        )
          stale();
        const now = new Date();
        const [approved] = await db
          .update(tasks)
          .set({
            status: "executing",
            validation: {
              ...z.record(z.string(), z.unknown()).parse(task.validation ?? {}),
              matching: {
                revision: task.revision,
                clientId: check.domain.owner?.id,
                patientId: check.domain.selected?.id,
                candidateIds: check.domain.matches.map((row) => row.id),
                acknowledged: input.acknowledgeMatches,
              },
            },
            approvedAt: now,
            approvedBy: ctx.user.id,
            approvedRevision: task.revision,
            updatedAt: now,
          })
          .where(
            and(
              eq(tasks.id, task.id),
              eq(tasks.status, "ready"),
              eq(tasks.revision, input.revision),
            ),
          )
          .returning();
        if (!approved) stale();
        await db.insert(ops).values({
          practiceId: t.practiceId,
          threadId: t.id,
          taskId: task.id,
          taskRevision: task.revision,
          sequence: 1,
          operationType: task.kind,
          idempotencyKey: v.key,
          requestHash: v.hash,
          executedBy: ctx.user.id,
        });
        const [claim] = await db
          .update(ops)
          .set({
            status: "executing",
            attemptCount: sql`${ops.attemptCount}+1`,
            startedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              effect(task),
              eq(ops.status, "pending"),
              eq(ops.requestHash, v.hash),
              eq(ops.idempotencyKey, v.key),
            ),
          )
          .returning();
        if (!claim) stale();
        await log(db, task, "approved", {
          reviewHash: v.hash,
          acknowledged: input.acknowledgeMatches,
          warningCount: check.clinical?.warnings.length,
        });
        if (isClinical(v.command)) {
          if (!check.clinical || !check.domain.owner) stale();
          const verified = await commitClinical(
            { ...ctx, db },
            v.command,
            v.key,
            check.clinical.warnings,
          );
          return complete(db, approved, claim, verified, {
            clientId: check.domain.owner.id,
            patientId: v.command.patientId,
            appointmentId: v.command.appointmentId,
          });
        }
        if (isImport(v.command)) {
          if (!check.document || !check.domain.owner) stale();
          const verified = await commitImport(
            { ...ctx, db },
            approved,
            claim,
            v.command,
            check.document,
          );
          return complete(db, approved, claim, verified, {
            clientId: check.domain.owner.id,
            patientId: v.command.plan.patientId,
            appointmentId: v.command.plan.appointmentId,
          });
        }
        const id = await executeAction({ ...ctx, db }, v.command);
        return finish(db, approved, claim, v.command, id);
      }),
    ),
  // Read-only restoration never dispatches a handler.
  status: procedure.input(ticket).query(({ ctx, input }) =>
    lockedThread(ctx, input.threadId, async (db, t) => {
      const task = await load(db, t.practiceId, ctx.user, input);
      const op = await existing(db, task);
      checkTicket(task, input, ctx.user, op);
      return op ? receipt(op) : { status: "uncommitted" as const };
    }),
  ),
  unresolved: procedure
    .input(z.object({ threadId: uuid }).strict())
    .query(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        await authorize(db, t.practiceId, ctx.user);
        return db
          .select({
            taskId: ops.taskId,
            revision: ops.taskRevision,
            key: ops.idempotencyKey,
            hash: ops.requestHash,
            status: ops.status,
            updatedAt: ops.updatedAt,
          })
          .from(ops)
          .where(
            and(
              eq(ops.practiceId, t.practiceId),
              eq(ops.threadId, t.id),
              eq(ops.executedBy, ctx.user.id),
              inArray(ops.status, [
                "pending",
                "executing",
                "reconciling",
                "failed",
              ]),
            ),
          )
          .orderBy(ops.updatedAt)
          .limit(100);
      }),
    ),
  reconcile: procedure.input(ticket).mutation(({ ctx, input }) =>
    lockedThread(ctx, input.threadId, async (db, t) => {
      const task = await load(db, t.practiceId, ctx.user, input);
      const op = await existing(db, task);
      const v = checkTicket(task, input, ctx.user, op);
      if (!op) return { status: "uncommitted" as const };
      if (!["executing", "reconciling"].includes(op.status)) return receipt(op);
      if (op.entityId) return finish(db, task, op, v.command, op.entityId);
      if (op.status === "reconciling") return receipt(op);
      // Unknown outcome without authoritative proof stays blocked. Never reissue a write.
      await db
        .update(ops)
        .set({ status: "reconciling", updatedAt: new Date() })
        .where(eq(ops.id, op.id));
      await db
        .update(tasks)
        .set({ status: "reconciling", updatedAt: new Date() })
        .where(eq(tasks.id, task.id));
      await log(db, task, "reconciling");
      return { status: "reconciling" as const };
    }),
  ),
});
