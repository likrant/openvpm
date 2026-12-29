import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  assistantTasks as tasks,
  assistantThreads as threads,
  assistantOperations as ops,
  assistantEvents as events,
  auditLog,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { publishIdentity } from "../assistant-identity";
import {
  verifyResult,
  stale,
  type Command,
} from "../assistant-action-handlers";
import { type Task, type Operation } from "./assistant-tickets";

export async function log(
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
export function receipt(op: Operation) {
  return {
    status: op.status,
    key: op.idempotencyKey,
    entityType: op.status === "completed" ? op.entityType : null,
    entityId: op.status === "completed" ? op.entityId : null,
    result: op.status === "completed" ? op.result : null,
  };
}
export async function finish(
  db: Database,
  task: Task,
  op: Operation,
  c: Command,
  id: string,
) {
  const verified = await verifyResult(db, task.practiceId, c, id);
  return complete(db, task, op, verified, verified.result);
}
export async function complete(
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
  // Keep only identifiers for recovery, never duplicate the chart content.
  const refs = z
    .object({
      revision: z.number().optional(),
      labIds: z.array(z.string().uuid()).optional(),
      fileId: z.string().uuid().nullable().optional(),
    })
    .parse(verified.result);
  await log(db, task, "completed", {
    key: op.idempotencyKey,
    hash: op.requestHash,
    entityId: verified.entityId,
    ...refs,
  });
  return receipt(done);
}
