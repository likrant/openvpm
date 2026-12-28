import { and, eq, gt, sql, desc } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { generateText, Output } from "ai";
import {
  assistantThreads as threads,
  assistantEvents as events,
  assistantArtifacts as artifacts,
  assistantTasks as tasks,
  assistantTaskSources as sources,
  assistantTaskDependencies as edges,
  assistantOperations as ops,
} from "@openpims/db";
import { db as root, type Database } from "@openpims/db/client";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import { lockedThread } from "../assistant-workspace";
import {
  connectTasks,
  applyPlanChange,
  decideTask,
} from "../assistant-plan-graph";
import { readArtifact } from "../assistant-artifacts";
import {
  configuredModel,
  configuredModelId,
  thinkingProviderOptions,
} from "@/lib/agent/runner";
import { modelUsageFromSdk } from "@/lib/ai/model-usage";
import { recordUsageEvent } from "@/lib/billing/usage";
import { assertMayCallProvider, recordScribeAudit } from "@/lib/scribe/guards";
import { assistantModel } from "@/lib/assistant/model-policy";
import {
  ASSISTANT_TEXT_MAX,
  ASSISTANT_FILES_MAX,
} from "@/lib/assistant/proposal";
import { planSchema, reviewPlan } from "@/lib/assistant/plan";
import { workspacePayload } from "@/lib/assistant/workspace";
import { planningPrompt } from "@/lib/assistant/prompts/planning";
import { randomUUID } from "node:crypto";

const procedure = protectedProcedure
  .use(requireRole("admin", "veterinarian"))
  .use(requireFeature("agent"));
const uuid = z.string().uuid();
const language = z.enum(["en", "uk", "ro", "it", "es-419"]);
const message = z.object({ threadId: uuid, eventId: uuid }).strict();
const conflict = () =>
  new TRPCError({
    code: "CONFLICT",
    message: "Review the current conversation again.",
  });
async function nextSequence(db: Database, threadId: string) {
  const [last] = await db
    .select({ n: events.sequence })
    .from(events)
    .where(eq(events.threadId, threadId))
    .orderBy(desc(events.sequence))
    .limit(1);
  return (last?.n ?? 0) + 1;
}
async function snapshot(
  db: Database,
  thread: typeof threads.$inferSelect,
  eventId: string,
) {
  const [event] = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.threadId, thread.id),
        eq(events.id, eventId),
        eq(events.actorId, thread.createdBy),
        eq(events.eventType, "message.received"),
        gt(events.expiresAt, new Date()),
      ),
    );
  if (!event || (!event.content?.trim() && event.inputType === "voice"))
    throw conflict();
  const [prior] = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.threadId, thread.id),
        eq(events.parentEventId, eventId),
        eq(events.eventType, "plan.proposed"),
      ),
    );
  if (prior) throw conflict();
  const attachments = await db
    .select({
      id: artifacts.id,
      ordinal: artifacts.ordinal,
      mimeType: artifacts.mimeType,
      status: artifacts.storageStatus,
      expiry: artifacts.expiresAt,
    })
    .from(artifacts)
    .where(
      and(
        eq(artifacts.threadId, thread.id),
        eq(artifacts.eventId, eventId),
        eq(artifacts.uploadedBy, thread.createdBy),
      ),
    )
    .orderBy(artifacts.ordinal);
  if (
    attachments.length > ASSISTANT_FILES_MAX ||
    attachments.some(
      (a, i) =>
        a.status !== "available" ||
        !a.expiry ||
        a.expiry <= new Date() ||
        a.ordinal !== i + 1,
    ) ||
    (!attachments.length && !event.content)
  )
    throw conflict();
  const cards = await db
    .select({
      id: tasks.id,
      kind: tasks.kind,
      revision: tasks.revision,
      status: tasks.status,
    })
    .from(tasks)
    .where(eq(tasks.threadId, thread.id))
    .orderBy(tasks.sortOrder, tasks.id);
  const dependencies = await db
    .select()
    .from(edges)
    .where(eq(edges.threadId, thread.id))
    .orderBy(edges.taskId, edges.dependsOnTaskId, edges.inputKey);
  return {
    revision: thread.revision,
    language: language.parse(thread.language),
    event,
    attachments,
    cards,
    dependencies,
  };
}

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
          index: z.number().int().nonnegative(),
          revision: z.number().int().positive(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      lockedThread(ctx, input.threadId, async (db, t) => {
        const decision = await applyPlanChange(
          db,
          t,
          input.proposalId,
          input.index,
          input.revision,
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
        return decision;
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
          text: z.string().trim().max(ASSISTANT_TEXT_MAX),
          mode: z.enum(["text", "file", "voice"]),
        })
        .strict(),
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
  propose: procedure
    .input(
      message.extend({
        selectedId: uuid.optional(),
        selectedRevision: z.number().int().optional(),
        selectedStatus: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Use a short independent read transaction so provider latency holds no row locks.
      const reader = { db: root, practiceId: ctx.practiceId, user: ctx.user };
      const before = await lockedThread(reader, input.threadId, (db, t) =>
        snapshot(db, t, input.eventId),
      );
      const { event, attachments, cards } = before;
      const selected = cards.findIndex((c) => c.id === input.selectedId);
      if (input.selectedId && selected < 0) throw conflict();
      if (
        (input.selectedRevision !== undefined &&
          cards[selected]?.revision !== input.selectedRevision) ||
        (input.selectedStatus !== undefined &&
          cards[selected]?.status !== input.selectedStatus)
      )
        throw conflict();
      const files = await Promise.all(
        attachments.map((a) => readArtifact(reader, input.threadId, a.id)),
      );
      await assertMayCallProvider(ctx, {
        name: "assistant-prepare",
        perMinute: 12,
        message: "Please wait before trying again.",
        unit: "ai_action",
      });
      const modelId = assistantModel(configuredModelId(), files.length > 0);
      const requestId = randomUUID();
      const result = await generateText({
        model: configuredModel(modelId),
        output: Output.object({ schema: planSchema }),
        system: planningPrompt(before.language),
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  message: event.content,
                  selected: selected + 1 || null,
                  cards: cards.map(({ kind, status }, i) => ({
                    position: i + 1,
                    kind,
                    status,
                  })),
                }),
              },
              ...files.flatMap((f, i) => [
                { type: "text" as const, text: "File " + (i + 1) },
                { type: "file" as const, data: f.body, mediaType: f.mimeType },
              ]),
            ],
          },
        ],
        providerOptions: thinkingProviderOptions(modelId, "low"),
        maxOutputTokens: 4096,
        abortSignal: AbortSignal.timeout(60000),
      }).catch(() => {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Planning failed.",
        });
      });
      await recordUsageEvent(
        ctx.db,
        {
          practiceId: ctx.practiceId,
          feature: "agent",
          sourceKey: "assistant:" + requestId,
          model: modelUsageFromSdk(modelId, result.usage),
        },
        { afterCommit: ctx.postCommitEffect },
      );
      await recordScribeAudit(ctx, "drafted", {
        documents: files.length,
        textLength: event.content?.length ?? 0,
      });
      return lockedThread(ctx, input.threadId, async (db, t) => {
        const now = await snapshot(db, t, event.id);
        if (JSON.stringify(now) !== JSON.stringify(before)) throw conflict();
        const parsed = workspacePayload(planSchema, result.output);
        const plan = reviewPlan(
          parsed,
          { id: event.id, text: event.content ?? "", attachments },
          cards,
          before.dependencies,
          input.selectedId,
        );
        const common = { practiceId: ctx.practiceId, threadId: t.id };
        const sequence = await nextSequence(db, t.id);
        const [proposal] = await db
          .insert(events)
          .values({
            ...common,
            sequence,
            parentEventId: event.id,
            eventType: "plan.proposed",
            actorType: "assistant",
            model: modelId,
            content: plan.reply,
            payload: plan,
            expiresAt: t.expiresAt,
          })
          .returning({ id: events.id });
        // Corrections and withdrawals are review diffs only. No approval or native write.
        const added: string[] = [];
        for (const change of plan.changes) {
          if (change.action !== "add") continue;
          const [task] = await db
            .insert(tasks)
            .values({
              ...common,
              createdBy: ctx.user.id,
              originEventId: event.id,
              kind: change.kind,
              title: change.title,
              input: { evidence: change.evidence },
              validation: {
                uncertainty: change.uncertainty,
                identityReviewRequired: change.identityReviewRequired,
              },
              status:
                change.identityReviewRequired || change.uncertainty.length
                  ? "needs_input"
                  : "draft",
              sortOrder: cards.length + added.length,
              expiresAt: new Date(
                Math.min(
                  Date.now() + 86400000,
                  t.expiresAt?.getTime() ?? Infinity,
                ),
              ),
            })
            .returning({ id: tasks.id });
          if (!task) throw conflict();
          await db.insert(sources).values(
            change.sources.map((s) => ({
              ...common,
              ...s,
              taskId: task.id,
              taskRevision: 1,
              sourceRole: "primary",
              disposition: s.artifactId ? "undecided" : null,
            })),
          );
          added.push(task.id);
        }
        await connectTasks(db, t, added);
        const [saved] = await db
          .update(threads)
          .set({ updatedAt: new Date(), revision: sql`${threads.revision}+1` })
          .where(eq(threads.id, t.id))
          .returning({ revision: threads.revision });
        return {
          revision: saved!.revision,
          proposalId: proposal!.id,
          added,
          ...plan,
        };
      });
    }),
});
