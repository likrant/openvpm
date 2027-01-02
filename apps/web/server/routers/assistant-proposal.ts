import { auditMeaning, evidenceParts } from "@/lib/assistant/meaning";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { generateText, Output } from "ai";
import {
  appointments,
  soapNotes,
  assistantThreads as threads,
  assistantEvents as events,
  assistantArtifacts as artifacts,
  assistantTasks as tasks,
  assistantTaskSources as sources,
  assistantTaskDependencies as edges,
} from "@openpims/db";
import { db as root, type Database } from "@openpims/db/client";
import { lockedThread } from "../assistant-workspace";
import { connectTasks } from "../assistant-plan-graph";
import { readArtifact } from "../assistant-artifacts";
import {
  configuredModel,
  configuredModelId,
  thinkingProviderOptions,
} from "@/lib/agent/runner";
import {
  EvidenceConflict,
  reviewGeneration,
} from "@/lib/assistant/review-generation";
import { recordUsageEvent } from "@/lib/billing/usage";
import { assertMayCallProvider, recordScribeAudit } from "@/lib/scribe/guards";
import { assistantModel } from "@/lib/assistant/model-policy";
import { ASSISTANT_FILES_MAX } from "@/lib/assistant/proposal";
import {
  TranscriptEvidenceError,
  proposedPlanSchema,
  editableCards,
  planFeedback,
  reviewPlan,
  taskInput,
  transcriptLines,
} from "@/lib/assistant/plan";
import { planningPrompt } from "@/lib/assistant/prompts/planning";
import { randomUUID } from "node:crypto";
import {
  language,
  procedure,
  uuid,
  message,
  nextSequence,
  conflict,
} from "./assistant-thread";

async function snapshot(
  db: Database,
  thread: typeof threads.$inferSelect,
  eventId: string,
  visitId?: string,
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
      originEventId: tasks.originEventId,
      kind: tasks.kind,
      title: tasks.title,
      revision: tasks.revision,
      status: tasks.status,
    })
    .from(tasks)
    .where(eq(tasks.threadId, thread.id))
    .orderBy(tasks.sortOrder, tasks.id);
  const expected = z
    .object({ expectedFiles: z.number() })
    .safeParse(event.payload);
  if (
    event.inputType === "visit" &&
    expected.success &&
    attachments.length !== expected.data.expectedFiles
  )
    throw conflict();
  const appointmentId = visitId ?? thread.appointmentId;
  const [visit] = appointmentId
    ? await db
        .select({ status: appointments.status, draft: soapNotes.id })
        .from(appointments)
        .leftJoin(
          soapNotes,
          and(
            eq(soapNotes.appointmentId, appointments.id),
            eq(soapNotes.practiceId, appointments.practiceId),
            eq(soapNotes.patientId, appointments.patientId),
            eq(soapNotes.status, "draft"),
            isNull(soapNotes.deletedAt),
          ),
        )
        .where(
          and(
            eq(appointments.id, appointmentId),
            visitId && thread.patientId
              ? eq(appointments.patientId, thread.patientId)
              : undefined,
            visitId && thread.clientId
              ? eq(appointments.clientId, thread.clientId)
              : undefined,
            eq(appointments.practiceId, thread.practiceId),
            isNull(appointments.deletedAt),
          ),
        )
    : [];
  if (visitId && (event.inputType !== "visit" || visit?.status !== "in_exam"))
    throw conflict();
  const dependencies = await db
    .select()
    .from(edges)
    .where(eq(edges.threadId, thread.id))
    .orderBy(edges.taskId, edges.dependsOnTaskId, edges.inputKey);
  const pending = editableCards(cards);
  return {
    revision: thread.revision,
    clientId: thread.clientId,
    patientId: thread.patientId,
    context: {
      clientSelected: !!thread.clientId,
      patientSelected: !!thread.patientId,
      appointmentStatus: visit?.status ?? null,
      hasSoapDraft: !!visit?.draft,
      cards: pending,
      pendingPatientSearches: pending
        .filter((card) => card.kind === "patient.find")
        .map((card) => cards[card.position - 1]!.title),
      awaitingOwner:
        !thread.clientId &&
        !thread.patientId &&
        pending.some((card) => card.kind === "patient.find") &&
        !pending.some(
          (card) =>
            card.kind === "client.find" || card.kind === "client.create",
        ),
    },
    language: language.parse(thread.language),
    event,
    attachments,
    cards,
    dependencies,
  };
}

export const propose = procedure
  .input(
    message.extend({
      language: language.optional(),
      visitIdentity: z
        .object({ clientId: uuid, patientId: uuid, appointmentId: uuid })
        .optional(),
      identifyingVisit: z.boolean().optional(),
      selectedId: uuid.optional(),
      selectedGroup: z
        .array(
          z.object({
            id: uuid,
            revision: z.number().int(),
            status: z.string(),
          }),
        )
        .min(2)
        .max(100)
        .optional(),
      selectedRevision: z.number().int().optional(),
      selectedStatus: z.string().optional(),
    }),
  )
  .mutation(async ({ ctx, input }) => {
    // Use a short independent read transaction so provider latency holds no row locks.
    const reader = { db: root, practiceId: ctx.practiceId, user: ctx.user };
    const before = await lockedThread(reader, input.threadId, (db, t) =>
      snapshot(db, t, input.eventId, input.visitIdentity?.appointmentId),
    );
    const outputLanguage = input.language ?? before.language;
    const { event, attachments, cards } = before;
    const visit = event.inputType === "visit";
    if (
      visit &&
      (!input.visitIdentity ||
        input.visitIdentity.patientId !== before.patientId ||
        input.visitIdentity.clientId !== before.clientId ||
        input.selectedId)
    )
      throw conflict();
    const group = input.selectedGroup?.map(({ id, revision, status }) => {
      const index = cards.findIndex(
        (c) => c.id === id && c.revision === revision && c.status === status,
      );
      const card = cards[index];
      if (!card || !card.originEventId || !editableCards([card]).length)
        throw conflict();
      return { card, position: index + 1 };
    });
    if (
      group &&
      (visit ||
        input.selectedId ||
        new Set(group.map((x) => x.card.originEventId)).size !== 1 ||
        new Set(group.map((x) => x.position)).size !== group.length)
    )
      throw conflict();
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
    const context = {
      ...before.context,
      selected: selected + 1 || null,
      editing: group?.map(({ position, card }) => ({
        position,
        title: card.title,
      })),
      visit,
      documentsOnly: files.length > 0 && !event.content?.trim(),
      identifyingVisit: !visit && !!input.identifyingVisit,
    };
    const requestId = randomUUID();
    const abortSignal = AbortSignal.timeout(files.length ? 120000 : 60000);
    // Only pass reviewed enum values back. Never turn draft text or file contents into instructions.
    let review: ReturnType<typeof planFeedback> | undefined;
    const { value: plan, usage } = await reviewGeneration(
      modelId,
      (retry) =>
        generateText({
          model: configuredModel(modelId),
          output: Output.object({ schema: proposedPlanSchema }),
          system: planningPrompt(outputLanguage, retry),
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    message: transcriptLines(event.content ?? "").map(
                      (line, i) => ({ line: i + 1, text: line.text }),
                    ),
                    review,
                    context,
                  }),
                },
                ...evidenceParts(files),
              ],
            },
          ],
          providerOptions: thinkingProviderOptions(modelId, "low"),
          maxOutputTokens: 8192,
          abortSignal,
        }),
      (output) =>
        reviewPlan(
          output,
          { id: event.id, text: event.content ?? "", attachments },
          cards,
          before.dependencies,
          group?.map((x) => x.card.id) ?? input.selectedId,
        ),
      (error) => error instanceof TranscriptEvidenceError,
      async (plan) => {
        const audit = await auditMeaning(
          "tasks",
          event.content ?? "",
          plan.changes.length
            ? plan.changes.map(
                ({
                  action,
                  kind,
                  title,
                  evidence,
                  searchQueries,
                  uncertainty,
                  document,
                  registration,
                  booking,
                }) => ({
                  document,
                  registration,
                  booking,
                  reply: plan.reply,
                  uncertainty,
                  action,
                  kind,
                  title,
                  searchQueries,
                  evidence,
                }),
              )
            : [{ reply: plan.reply }],
          abortSignal,
          files,
          context,
          outputLanguage,
        );
        review = planFeedback(plan.changes, audit.supported);
        return audit;
      },
    ).catch((error) => {
      if (
        error instanceof EvidenceConflict ||
        error instanceof TranscriptEvidenceError
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Cannot verify this plan. Clarify the requested actions and sources.",
        });
      }
      throw error;
    });
    await recordUsageEvent(
      ctx.db,
      {
        practiceId: ctx.practiceId,
        feature: "agent",
        sourceKey: "assistant:" + requestId,
        model: usage,
      },
      { afterCommit: ctx.postCommitEffect },
    );
    await recordScribeAudit(ctx, "drafted", {
      documents: files.length,
      textLength: event.content?.length ?? 0,
    });
    return lockedThread(ctx, input.threadId, async (db, t) => {
      const now = await snapshot(
        db,
        t,
        event.id,
        input.visitIdentity?.appointmentId,
      );
      if (JSON.stringify(now) !== JSON.stringify(before)) throw conflict();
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
            ...(input.visitIdentity &&
            [
              "soap.prepare",
              "soap.update",
              "prescription.create",
              "document.attach",
              "laboratory.import",
            ].includes(change.kind)
              ? input.visitIdentity
              : {}),
            kind: change.kind,
            title: change.title,
            input: taskInput.parse(change),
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
        .set({
          language: outputLanguage,
          updatedAt: new Date(),
          revision: sql`${threads.revision}+1`,
        })
        .where(eq(threads.id, t.id))
        .returning({ revision: threads.revision });
      return {
        revision: saved!.revision,
        proposalId: proposal!.id,
        added,
        ...plan,
      };
    });
  });
