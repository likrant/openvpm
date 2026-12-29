import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  assistantTasks as tasks,
  assistantOperations as ops,
  users,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { command, stale } from "../assistant-action-handlers";

import { uuid } from "./assistant-thread";
export { uuid };
export const ref = z
  .object({
    threadId: uuid,
    taskId: uuid,
    revision: z.number().int().positive(),
  })
  .strict();
export const ticket = ref.extend({
  key: uuid,
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});
export const review = z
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
export type Task = typeof tasks.$inferSelect;
export type Operation = typeof ops.$inferSelect;
export type User = { id: string; role: string };
export type Ref = z.infer<typeof ref>;
export type Ticket = z.infer<typeof ticket>;

export async function authorize(db: Database, scope: string, user: User) {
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
export async function load(db: Database, scope: string, user: User, r: Ref) {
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
export function effect(task: Task) {
  return and(
    eq(ops.practiceId, task.practiceId),
    eq(ops.threadId, task.threadId),
    eq(ops.taskId, task.id),
    eq(ops.taskRevision, task.revision),
    eq(ops.sequence, 1),
  );
}
export async function existing(db: Database, task: Task) {
  const [row] = await db.select().from(ops).where(effect(task)).for("update");
  return row;
}
export function checkTicket(task: Task, t: Ticket, user: User, op?: Operation) {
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
