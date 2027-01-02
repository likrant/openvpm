import { auditMeaning } from "@/lib/assistant/meaning";
import { assistantModel } from "@/lib/assistant/model-policy";
import {
  assistantPrompt,
  attachedDocumentRequest,
  documentLabel,
} from "@/lib/assistant/prompts";
import { generateText, Output } from "ai";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import {
  configuredModel,
  configuredModelId,
  thinkingProviderOptions,
} from "@/lib/agent/runner";
import { reviewGeneration } from "@/lib/assistant/review-generation";
import { recordUsageEvent } from "@/lib/billing/usage";
import { assertMayCallProvider, recordScribeAudit } from "@/lib/scribe/guards";
import {
  assistantResponseSchema,
  ASSISTANT_TEXT_MAX,
  ASSISTANT_BASE64_MAX,
  ASSISTANT_FILE_TYPES,
  ASSISTANT_FILES_MAX,
  decodeAssistantFile,
  proposedActions,
  documentDestination,
  clearCombinedIdentity,
  hasIncompleteDocumentCoverage,
} from "@/lib/assistant/proposal";
import { createHash, randomUUID } from "node:crypto";
import { authorizeVoiceCommand } from "@/lib/assistant/voice-command";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import {
  appointments,
  assistantChats,
  assistantRegistrationDrafts,
  patients,
  practices,
} from "@openpims/db";
import {
  assistantChatTurnsSchema,
  chatPromptHistory,
  contextTurns,
  multipleDocumentIdentities,
} from "@/lib/assistant/chat-history";

const language = z.enum(["en", "uk", "ro", "it", "es-419"]);
const fileSchema = z
  .object({
    mimeType: z.enum(ASSISTANT_FILE_TYPES),
    data: z.string().max(ASSISTANT_BASE64_MAX),
  })
  .strict();

export const assistantRouter = createRouter({
  prepare: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(
      z
        .object({
          text: z.string().trim().max(ASSISTANT_TEXT_MAX),
          language,
          context: z
            .enum(["client_new", "patient_new", "records", "other"])
            .optional(),
          chatId: z.string().uuid().optional(),
          appointmentId: z.string().uuid().nullable().optional(),
          patientContextId: z.string().uuid().nullable().optional(),
          // Older clients send this field. Only server-owned history goes to the model.
          history: z
            .array(
              z
                .object({
                  role: z.enum(["user", "assistant"]),
                  content: z.string().max(ASSISTANT_TEXT_MAX),
                })
                .strict(),
            )
            .max(12)
            .optional(),
          files: z.array(fileSchema).max(ASSISTANT_FILES_MAX),
        })
        .strict()
        .refine(
          (v) => Boolean(v.text || v.files.length),
          "Enter text or add a document.",
        ),
    )
    .mutation(async ({ ctx, input }) => {
      let files: { type: "file"; data: Uint8Array; mediaType: string }[];
      try {
        files = input.files.map((file) => ({
          type: "file" as const,
          data: decodeAssistantFile(file),
          mediaType: file.mimeType,
        }));
      } catch {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Unsupported, invalid or oversized document.",
        });
      }
      const assertRegistrationClosed = async () => {
        const [pending] = await ctx.db
          .select({ id: assistantRegistrationDrafts.id })
          .from(assistantRegistrationDrafts)
          .where(
            and(
              eq(assistantRegistrationDrafts.practiceId, ctx.practiceId),
              eq(assistantRegistrationDrafts.createdBy, ctx.user.id),
              eq(assistantRegistrationDrafts.status, "pending"),
              gt(assistantRegistrationDrafts.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (pending)
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Complete or discard the reviewed registration first.",
          });
      };
      await assertRegistrationClosed();
      let savedTurns: unknown;
      let previousTurns = assistantChatTurnsSchema.parse([]);
      if (input.chatId) {
        const [chat] = await ctx.db
          .select({ turns: assistantChats.turns })
          .from(assistantChats)
          .where(
            and(
              eq(assistantChats.id, input.chatId),
              eq(assistantChats.practiceId, ctx.practiceId),
              eq(assistantChats.createdBy, ctx.user.id),
              gt(assistantChats.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (!chat)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Chat not found or expired.",
          });
        savedTurns = chat.turns;
        previousTurns = assistantChatTurnsSchema.parse(chat.turns);
        if (previousTurns.length >= 50)
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Start a new chat.",
          });
      }
      const patientContextId =
        input.patientContextId !== undefined
          ? input.patientContextId
          : (previousTurns.at(-1)?.patientContextId ?? null);
      const appointmentId =
        input.appointmentId === undefined
          ? (previousTurns.at(-1)?.appointmentId ?? null)
          : input.appointmentId;
      const scoped = contextTurns(previousTurns, {
        patientContextId,
        appointmentId,
      });
      if (previousTurns.length && !scoped.length) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Start a new chat for this patient or visit.",
        });
      }
      async function validateContext() {
        if (appointmentId) {
          if (!patientContextId) throw new TRPCError({ code: "BAD_REQUEST" });
          const [visit] = await ctx.db
            .select({ id: appointments.id })
            .from(appointments)
            .where(
              and(
                eq(appointments.id, appointmentId),
                eq(appointments.patientId, patientContextId),
                eq(appointments.practiceId, ctx.practiceId),
                isNull(appointments.deletedAt),
              ),
            )
            .limit(1);
          if (!visit)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Visit not found.",
            });
        }
        if (patientContextId) {
          const [patient] = await ctx.db
            .select({ id: patients.id })
            .from(patients)
            .innerJoin(
              practices,
              and(
                eq(practices.id, patients.practiceId),
                isNull(practices.deletedAt),
              ),
            )
            .where(
              and(
                eq(patients.id, patientContextId),
                eq(patients.practiceId, ctx.practiceId),
                isNull(patients.deletedAt),
              ),
            )
            .limit(1);
          if (!patient)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Patient not found.",
            });
        }
      }
      await validateContext();
      await assertMayCallProvider(ctx, {
        name: "assistant-prepare",
        perMinute: 12,
        message: "Please wait before trying again.",
        unit: "ai_action",
      });
      // Use server-owned chat history so a follow-up stays on the document model.
      const documentChat =
        files.length > 0 || scoped.some((turn) => turn.hadAttachments);
      const modelId = assistantModel(configuredModelId(), documentChat);
      try {
        const abortSignal = AbortSignal.timeout(60_000);
        const { value, usage } = await reviewGeneration(
          modelId,
          () =>
            generateText({
              model: configuredModel(modelId),
              output: Output.object({ schema: assistantResponseSchema }),
              system: assistantPrompt(
                input.language,
                input.context,
                documentChat,
              ),
              messages: [
                ...chatPromptHistory(scoped),
                {
                  role: "user" as const,
                  content: [
                    {
                      type: "text" as const,
                      text: input.text || attachedDocumentRequest,
                    },
                    ...files.flatMap((file, index) => [
                      { type: "text" as const, text: documentLabel(index) },
                      file,
                    ]),
                  ],
                },
              ],
              maxOutputTokens: 4096,
              abortSignal,
              providerOptions: thinkingProviderOptions(modelId, "low"),
            }),
          (output) => {
            const rawProposal = assistantResponseSchema.parse(output);
            const documentCoverageIncomplete = hasIncompleteDocumentCoverage(
              files.length,
              rawProposal.documents,
            );
            const identityReviewRequired = multipleDocumentIdentities(
              files.length,
              rawProposal.documents,
              scoped,
            );
            const proposal = identityReviewRequired
              ? clearCombinedIdentity(rawProposal)
              : rawProposal;
            const actions =
              identityReviewRequired || documentChat
                ? []
                : (proposal.clinical ?? []);
            // Never prefill from a document, an unresolved identity or a mixed clinical request.
            const candidate =
              !actions.length &&
              !identityReviewRequired &&
              !documentChat &&
              proposal.navigation?.kind !== "none"
                ? proposal.navigation
                : null;
            if (proposal.clinical) proposal.clinical = actions;
            return {
              proposal,
              candidate,
              identityReviewRequired,
              documentCoverageIncomplete,
              candidates: candidate ? [candidate] : actions,
            };
          },
          () => false,
          async ({ candidates }) =>
            candidates.length
              ? auditMeaning("actions", input.text, candidates, abortSignal)
              : null,
        );
        const {
          proposal,
          candidate,
          identityReviewRequired,
          documentCoverageIncomplete,
        } = value;
        const navigation = candidate
          ? authorizeVoiceCommand(
              candidate,
              ctx.user.role,
              input.context ?? "other",
              input.files.length > 0,
              true,
            )
          : null;

        const documents = proposal.documents.map((document) => ({
          ...document,
          destination: documentDestination(document.type),
        }));
        await recordUsageEvent(
          ctx.db,
          {
            practiceId: ctx.practiceId,
            feature: "agent",
            sourceKey: `assistant:${randomUUID()}`,
            model: usage,
          },
          { afterCommit: ctx.postCommitEffect },
        );
        await recordScribeAudit(ctx, "drafted", {
          documents: files.length,
          textLength: input.text.length,
        });
        const chatId = input.chatId ?? randomUUID();
        const sourceDigests = files.length
          ? files.map((file) =>
              createHash("sha256").update(file.data).digest("hex"),
            )
          : previousTurns.at(-1)?.sourceDigests;
        const turns = assistantChatTurnsSchema.parse([
          ...previousTurns,
          {
            text: input.text,
            sourceDigests,
            patientContextId,
            appointmentId,
            hadAttachments: input.files.length > 0,
            proposal,
            navigation,
            identityReviewRequired,
            documentCoverageIncomplete,
          },
        ]);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        // Provider latency must not hold registration or chat locks.
        await ctx.db.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`assistant-preview:${ctx.practiceId}:${ctx.user.id}`}, 0))`,
        );
        await assertRegistrationClosed();
        await validateContext();
        if (input.chatId) {
          const [updated] = await ctx.db
            .update(assistantChats)
            .set({ turns, updatedAt: now, expiresAt })
            .where(
              and(
                eq(assistantChats.id, chatId),
                eq(assistantChats.practiceId, ctx.practiceId),
                eq(assistantChats.createdBy, ctx.user.id),
                gt(assistantChats.expiresAt, now),
                sql`${assistantChats.turns} = ${JSON.stringify(savedTurns)}::jsonb`,
              ),
            )
            .returning({ id: assistantChats.id });
          if (!updated)
            throw new TRPCError({
              code: "CONFLICT",
              message: "Chat changed. Reload before continuing.",
            });
        } else {
          await ctx.db
            .insert(assistantChats)
            .values({
              id: chatId,
              practiceId: ctx.practiceId,
              createdBy: ctx.user.id,
              turns,
              expiresAt,
            });
        }
        // Server-owned capability: model output cannot grant a write operation.
        return {
          chatId,
          patientContextId,
          proposal,
          documents,
          sourceDigests,
          navigation,
          identityReviewRequired,
          documentCoverageIncomplete,
          actions: proposedActions(proposal.requestedActions),
          capability: "preview_only" as const,
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not prepare the proposal. Please try again.",
        });
      }
    }),
});
