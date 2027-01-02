import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import {
  assistantThreads as threads,
  assistantEvents as events,
  assistantTasks as tasks,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { withTenant } from "@/lib/tenant-db";
import { workspacePayload } from "@/lib/assistant/workspace";
import type { z } from "zod";

type StaffContext = { db: Database; practiceId: string; user: { id: string } };

// Only call from authorized staff procedures. Never take scope from the proposal.
export async function lockedThread<T>(
  ctx: StaffContext,
  threadId: string,
  run: (db: Database, thread: typeof threads.$inferSelect) => Promise<T>,
) {
  return withTenant(ctx.db, ctx.practiceId, async (db) => {
    await db.execute(
      sql`select set_config('app.assistant_actor_id', ${ctx.user.id}, true)`,
    );
    const [thread] = await db
      .select()
      .from(threads)
      .where(
        and(
          eq(threads.practiceId, ctx.practiceId),
          eq(threads.id, threadId),
          eq(threads.createdBy, ctx.user.id),
          eq(threads.status, "active"),
          or(isNull(threads.expiresAt), gt(threads.expiresAt, new Date())),
        ),
      )
      .for("update");
    if (!thread) throw new Error("Thread unavailable");
    return run(db, thread);
  });
}

// Each proposal creates an independent card. Never retire another pending review.
export function proposeTasks(
  ctx: StaffContext,
  threadId: string,
  threadRevision: number,
  proposals: ReadonlyArray<{
    handler: { kind: string; version: number; schema: z.ZodType };
    originEventId: string;
    title: string;
    input: unknown;
  }>,
) {
  if (!proposals.length) return Promise.resolve([]);
  return lockedThread(ctx, threadId, async (db, thread) => {
    if (thread.revision !== threadRevision) throw new Error("Stale proposal");
    const scope = { practiceId: ctx.practiceId, threadId };
    const [last] = await db
      .select({ sequence: sql<number>`coalesce(max(${events.sequence}),0)` })
      .from(events)
      .where(
        and(
          eq(events.practiceId, ctx.practiceId),
          eq(events.threadId, threadId),
        ),
      );
    let sequence = last?.sequence ?? 0;
    const created = [];
    for (const proposal of proposals) {
      const handler = proposal.handler;
      const input = workspacePayload(handler.schema, proposal.input);
      const [task] = await db
        .insert(tasks)
        .values({
          ...scope,
          createdBy: ctx.user.id,
          originEventId: proposal.originEventId,
          title: proposal.title,
          kind: handler.kind,
          schemaVersion: handler.version,
          input,
          clientId: thread.clientId,
          patientId: thread.patientId,
          appointmentId: thread.appointmentId,
          expiresAt: thread.expiresAt,
        })
        .returning();
      if (!task) throw new Error("Task unavailable");
      await db
        .insert(events)
        .values({
          ...scope,
          sequence: ++sequence,
          parentEventId: proposal.originEventId,
          taskId: task.id,
          taskRevision: task.revision,
          actorType: "assistant",
          eventType: "task.proposed",
        });
      created.push(task);
    }
    await db
      .update(threads)
      .set({ updatedAt: new Date(), revision: thread.revision + 1 })
      .where(
        and(
          eq(threads.id, threadId),
          eq(threads.practiceId, ctx.practiceId),
          eq(threads.createdBy, ctx.user.id),
        ),
      );
    return created;
  });
}
