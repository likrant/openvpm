import { recoverNative } from "../assistant-recovery";
import { isClinical } from "@/lib/assistant/clinical";
import { commitClinical } from "../assistant-clinical";
import { isImport } from "@/lib/assistant/import-command";
import { commitImport } from "../assistant-import";
import { reserveOriginal } from "./assistant-chart";
import { retireReview } from "@/lib/assistant/retention";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  assistantTasks as tasks,
  assistantOperations as ops,
} from "@openpims/db";
import { createRouter } from "../trpc";
import { procedure as staff } from "./assistant-thread";
import { lockedThread } from "../assistant-workspace";
import { command, executeAction, stale } from "../assistant-action-handlers";
import {
  uuid,
  ref,
  ticket,
  review,
  authorize,
  load,
  effect,
  existing,
  checkTicket,
} from "./assistant-tickets";
import { inspect } from "./assistant-inspection";
import { log, receipt, finish, complete } from "./assistant-receipts";

function checkPatientOwner(
  thread: { clientId: string | null; patientId: string | null },
  kind: string,
  ownerId?: string,
) {
  if (kind === "patient.find" && !thread.patientId && thread.clientId && thread.clientId !== ownerId)
    stale();
}

const procedure = staff.use(async ({ next }) => {
  const result = await next();
  if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR")
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Check operation status before retrying.",
    });
  return result;
});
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
        checkPatientOwner(t, input.command.kind, domain.owner?.id);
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
        checkPatientOwner(t, v.command.kind, check.domain.owner?.id);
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
      if (isClinical(v.command) || isImport(v.command)) {
        const proof = await recoverNative(db, task, op, v.command, v.uploadKey);
        if (proof) return complete(db, task, op, proof.verified, proof.ids);
      } else if (op.entityId)
        return finish(db, task, op, v.command, op.entityId);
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
