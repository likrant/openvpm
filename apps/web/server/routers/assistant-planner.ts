import { and, eq, gt, sql, desc } from "drizzle-orm";
import { z } from "zod";
import {
  assistantThreads as threads,
  assistantEvents as events,
  assistantTasks as tasks,
  assistantTaskSources as sources,
  assistantTaskDependencies as edges,
  assistantOperations as ops,
} from "@openpims/db";
import { createRouter } from "../trpc";
import { lockedThread } from "../assistant-workspace";
import { applyPlanChange, decideTask } from "../assistant-plan-graph";
import { SCRIBE_TRANSCRIPT_MAX_LENGTH } from "@/lib/scribe/policy";
import {
  ASSISTANT_FILES_MAX,
  ASSISTANT_TEXT_MAX,
} from "@/lib/assistant/proposal";
import {
  procedure,
  uuid,
  message,
  nextSequence,
  conflict,
  language,
} from "./assistant-thread";
import { treatmentPlanAuthoringEnabled } from "@/lib/treatment-plan-authoring/policy";
import { MAX_PLAN_CHANGES } from "@/lib/assistant/plan";
import { history } from "./assistant-history";
import { propose } from "./assistant-proposal";

export const assistantPlannerRouter = createRouter({
  list: procedure.query(async ({ ctx }) => {
    await ctx.db.execute(
      sql`select set_config('app.assistant_actor_id',${ctx.user.id},true)`,
    );
    return ctx.db
      .select({
        id: threads.id,
        title: threads.title,
        lastActivityAt: threads.lastActivityAt,
      })
      .from(threads)
      .where(
        and(
          eq(threads.createdBy, ctx.user.id),
          eq(threads.practiceId, ctx.practiceId),
          eq(threads.status, "active"),
          gt(threads.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(threads.lastActivityAt), threads.id);
  }),
  decide: procedure
    .input(
      z
        .object({
          threadId: uuid,
          taskId: uuid,
          status: z.string(),
          revision: z.number().int().positive(),
          threadRevision: z.number().int().positive(),
          decision: z.enum([
            "withdraw",
            "defer",
            "resume",
            "switchRegistration",
          ]),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const change = await decideTask(db, t, input);
        await db.insert(events).values({
          practiceId: t.practiceId,
          threadId: t.id,
          taskId: change.taskId,
          taskRevision: change.taskRevision,
          sequence: await nextSequence(db, t.id),
          eventType: "task." + change.action,
          actorType: "user",
          actorId: ctx.user.id,
          expiresAt: t.expiresAt,
        });
        return change;
      }),
    ),
  get: procedure
    .input(z.object({ threadId: uuid }).strict())
    .query(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const timeline = await db
          .select()
          .from(events)
          .where(
            and(eq(events.threadId, t.id), gt(events.expiresAt, new Date())),
          )
          .orderBy(events.sequence);
        const cards = await db
          .select()
          .from(tasks)
          .where(and(eq(tasks.threadId, t.id), gt(tasks.expiresAt, new Date())))
          .orderBy(tasks.sortOrder, tasks.id);
        const operations = await db
          .select({
            taskId: ops.taskId,
            revision: ops.taskRevision,
            sequence: ops.sequence,
            status: ops.status,
            entityId: ops.entityId,
            entityType: ops.entityType,
            key: ops.idempotencyKey,
            hash: ops.requestHash,
          })
          .from(ops)
          .where(and(eq(ops.threadId, t.id), eq(ops.executedBy, ctx.user.id)))
          .orderBy(ops.sequence);
        const dependencies = await db
          .select()
          .from(edges)
          .where(eq(edges.threadId, t.id));
        const evidence = await db
          .select()
          .from(sources)
          .where(eq(sources.threadId, t.id));
        return {
          revision: t.revision,
          defaults: {
            clientId: t.clientId,
            patientId: t.patientId,
            appointmentId: t.appointmentId,
          },
          treatmentPlansEnabled: treatmentPlanAuthoringEnabled(),
          timeline,
          operations,
          cards,
          dependencies,
          sources: evidence.filter((s) =>
            cards.some(
              (c) => c.id === s.taskId && c.revision === s.taskRevision,
            ),
          ),
        };
      }),
    ),
  applyChange: procedure
    .input(
      z
        .object({
          threadId: uuid,
          proposalId: uuid,
          index: z.union([
            z.number().int().nonnegative(),
            z
              .array(z.number().int().nonnegative())
              .min(2)
              .max(MAX_PLAN_CHANGES),
          ]),
          revision: z.number().int().positive(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        // A conflict on any draft rolls back the entire selection, including its audit events.
        let current = t;
        const indices = Array.isArray(input.index)
          ? input.index
          : [input.index];
        if (input.revision !== t.revision) throw conflict();
        const decisions = [];
        for (const index of indices) {
          const decision = await applyPlanChange(
            db,
            current,
            input.proposalId,
            index,
            current.revision,
          );
          await db.insert(events).values({
            practiceId: t.practiceId,
            threadId: t.id,
            actorType: "user",
            actorId: ctx.user.id,
            eventType: "task." + decision.action,
            sequence: await nextSequence(db, t.id),
            parentEventId: input.proposalId,
            taskId: decision.taskId,
            taskRevision: decision.taskRevision,
            expiresAt: t.expiresAt,
          });
          current = { ...current, revision: decision.revision };
          decisions.push(decision);
        }
        return decisions.at(-1)!;
      }),
    ),
  start: procedure
    .input(z.object({ language }).strict())
    .mutation(async ({ ctx, input }) => {
      await ctx.db.execute(
        sql`select set_config('app.assistant_actor_id',${ctx.user.id},true)`,
      );
      const [thread] = await ctx.db
        .insert(threads)
        .values({
          practiceId: ctx.practiceId,
          createdBy: ctx.user.id,
          language: input.language,
          expiresAt: new Date(Date.now() + 30 * 86400000),
        })
        .returning({ id: threads.id });
      return thread!;
    }),
  receive: procedure
    .input(
      z
        .object({
          threadId: uuid,
          text: z.string().trim().max(SCRIBE_TRANSCRIPT_MAX_LENGTH),
          expectedFiles: z
            .number()
            .int()
            .min(0)
            .max(ASSISTANT_FILES_MAX)
            .optional(),
          mode: z.enum(["text", "file", "voice", "visit"]),
        })
        .strict()
        .refine(({ mode, text }) =>
          mode === "visit" ? !!text : text.length <= ASSISTANT_TEXT_MAX,
        ),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const sequence = await nextSequence(db, t.id);
        const [event] = await db
          .insert(events)
          .values({
            practiceId: ctx.practiceId,
            threadId: t.id,
            actorType: "user",
            actorId: ctx.user.id,
            eventType: "message.received",
            sequence,
            inputType: input.mode,
            payload:
              input.mode === "visit"
                ? { expectedFiles: input.expectedFiles ?? 0 }
                : undefined,
            content: input.text,
            expiresAt: t.expiresAt,
          })
          .returning({ id: events.id, sequence: events.sequence });
        await db
          .update(threads)
          .set({
            updatedAt: new Date(),
            lastActivityAt: new Date(),
            revision: t.revision + 1,
          })
          .where(eq(threads.id, t.id));
        return event!;
      }),
    ),
  // Reserve the voice message before calling scribe.transcribeSegment. A late
  // transcript fills only that reservation and cannot reorder later messages.
  transcript: procedure
    .input(
      message.extend({
        text: z.string().trim().min(1).max(ASSISTANT_TEXT_MAX),
      }),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const [source] = await db
          .update(events)
          .set({ content: input.text })
          .where(
            and(
              eq(events.threadId, t.id),
              eq(events.id, input.eventId),
              eq(events.actorId, ctx.user.id),
              eq(events.inputType, "voice"),
              eq(events.content, ""),
              eq(events.eventType, "message.received"),
            ),
          )
          .returning({ id: events.id });
        if (!source) throw conflict();
        await db.insert(events).values({
          practiceId: ctx.practiceId,
          threadId: t.id,
          actorType: "user",
          actorId: ctx.user.id,
          eventType: "speech.transcribed",
          sequence: await nextSequence(db, t.id),
          parentEventId: source.id,
          expiresAt: t.expiresAt,
        });
        await db
          .update(threads)
          .set({ updatedAt: new Date(), revision: t.revision + 1 })
          .where(eq(threads.id, t.id));
        return source;
      }),
    ),
  history,
  propose,
});
