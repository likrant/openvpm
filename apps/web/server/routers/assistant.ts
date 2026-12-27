import { assistantPrompt, attachedDocumentRequest, documentLabel } from "@/lib/assistant/prompts";
import { clinicalActions, reviewActions } from "@/lib/assistant/clinical-actions";
import { generateText, Output } from "ai";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, protectedProcedure, requireFeature, requireRole } from "../trpc";
import { configuredModel, configuredModelId, thinkingProviderOptions } from "@/lib/agent/runner";
import { modelUsageFromSdk } from "@/lib/ai/model-usage";
import { recordUsageEvent } from "@/lib/billing/usage";
import { assertMayCallProvider, recordScribeAudit } from "@/lib/scribe/guards";
import { assistantProposalSchema, ASSISTANT_TEXT_MAX, ASSISTANT_BASE64_MAX, ASSISTANT_FILE_TYPES, ASSISTANT_FILES_MAX, decodeAssistantFile, proposedActions, documentDestination, multipleDocumentIdentities, clearCombinedIdentity, hasIncompleteDocumentCoverage } from "@/lib/assistant/proposal";
import { createHash, randomUUID } from "node:crypto";
import { authorizeVoiceCommand, voiceCommandSchema } from "@/lib/assistant/voice-command";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { assistantChats, assistantRegistrationDrafts, patients, practices } from "@openpims/db";
import { assistantChatTurnsSchema, chatPromptHistory } from "@/lib/assistant/chat-history";

const language = z.enum(["en", "uk", "ro", "it", "es-419"]);
const fileSchema = z.object({ mimeType: z.enum(ASSISTANT_FILE_TYPES), data: z.string().max(ASSISTANT_BASE64_MAX) }).strict();

export const assistantRouter = createRouter({
  prepare: protectedProcedure.use(requireRole("admin", "veterinarian")).use(requireFeature("agent"))
    .input(z.object({
      text: z.string().trim().max(ASSISTANT_TEXT_MAX),
      language,
      context: z.enum(["client_new", "patient_new", "records", "other"]).optional(),
      chatId: z.string().uuid().optional(),
      patientContextId: z.string().uuid().nullable().optional(),
      // Older clients send this field. Only server-owned history goes to the model.
      history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(ASSISTANT_TEXT_MAX) }).strict()).max(12).optional(),
      files: z.array(fileSchema).max(ASSISTANT_FILES_MAX),
    }).strict().refine(v => Boolean(v.text || v.files.length), "Enter text or add a document."))
    .mutation(async ({ ctx, input }) => {
      let files: { type: "file"; data: Uint8Array; mediaType: string }[];
      try { files = input.files.map(file => ({ type: "file" as const, data: decodeAssistantFile(file), mediaType: file.mimeType })); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Unsupported, invalid or oversized document." }); }
      await ctx.db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`assistant-preview:${ctx.practiceId}:${ctx.user.id}`}, 0))`);
      const [pending] = await ctx.db.select({ id: assistantRegistrationDrafts.id }).from(assistantRegistrationDrafts).where(and(eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id), eq(assistantRegistrationDrafts.status, "pending"), gt(assistantRegistrationDrafts.expiresAt, new Date()))).limit(1);
      if (pending) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Complete or discard the reviewed registration first." });
      let previousTurns = assistantChatTurnsSchema.parse([]);
      if (input.chatId) {
        const [chat] = await ctx.db.select({ turns: assistantChats.turns }).from(assistantChats).where(and(eq(assistantChats.id, input.chatId), eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id), gt(assistantChats.expiresAt, new Date()))).for("update").limit(1);
        if (!chat) throw new TRPCError({ code: "NOT_FOUND", message: "Chat not found or expired." });
        previousTurns = assistantChatTurnsSchema.parse(chat.turns);
        if (previousTurns.length >= 50) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Start a new chat." });
      }
      const patientContextId = input.patientContextId !== undefined ? input.patientContextId : previousTurns.at(-1)?.patientContextId ?? null;
      if (patientContextId) {
        const [patient] = await ctx.db.select({ id: patients.id }).from(patients).innerJoin(practices, and(eq(practices.id, patients.practiceId), isNull(practices.deletedAt))).where(and(eq(patients.id, patientContextId), eq(patients.practiceId, ctx.practiceId), isNull(patients.deletedAt))).for("share", { of: patients }).limit(1);
        if (!patient) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      }
      const history = chatPromptHistory(previousTurns);
      if (previousTurns.some(turn => turn.identityReviewRequired)) history.push({ role: "assistant", content: JSON.stringify({ identityReviewRequired: true }) });
      await assertMayCallProvider(ctx, { name: "assistant-prepare", perMinute: 12, message: "Please wait before trying again.", unit: "ai_action" });
      // Use server-owned chat history so a follow-up stays on the document model.
      const documentChat = files.length > 0 || previousTurns.some(turn => turn.hadAttachments);
      const base = configuredModelId();
      const commandDefault = base === "gemini-3.5-flash" ? "gemini-3.1-flash-lite" : base;
      const modelId = documentChat
        ? process.env.AI_DOCUMENT_MODEL?.trim() || base
        : process.env.AI_COMMAND_MODEL?.trim() || commandDefault;
      try {
        const result = await generateText({
          model: configuredModel(modelId),
          output: Output.object({ schema: assistantProposalSchema.extend({ clinical: clinicalActions, navigation: voiceCommandSchema.nullable() }) }),
          system: assistantPrompt(input.language, input.context),
          messages: [
            ...history.map(turn => ({ role: turn.role, content: turn.content })),
            { role: "user" as const, content: [{ type: "text" as const, text: input.text || attachedDocumentRequest }, ...files.flatMap((file, index) => [{ type: "text" as const, text: documentLabel(index) }, file])] },
          ],
          maxOutputTokens: 4096,
          abortSignal: AbortSignal.timeout(60_000),
          providerOptions: thinkingProviderOptions(modelId, "low"),
        });
        const rawProposal = assistantProposalSchema.parse(result.output);
        const documentCoverageIncomplete = hasIncompleteDocumentCoverage(files.length, rawProposal.documents);
        const identityReviewRequired = multipleDocumentIdentities(files.length, rawProposal.documents, history) || (files.length > 0 && previousTurns.some(turn => turn.hadAttachments));
        const proposal = identityReviewRequired ? clearCombinedIdentity(rawProposal) : rawProposal;
        if (proposal.clinical) proposal.clinical = identityReviewRequired || documentChat ? [] : reviewActions(proposal.clinical, input.text || "");
        const suggestedNavigation = input.text ? authorizeVoiceCommand(proposal.navigation, ctx.user.role, input.context ?? "other", input.files.length > 0, input.text) : null;
        // Never prefill a client or patient from a conversation containing
        // multiple potentially unrelated source documents.
        const navigation = proposal.clinical?.length ? null : identityReviewRequired && suggestedNavigation && ["client_new", "patient_new", "fill_client", "fill_patient", "record_new", "record_fill"].includes(suggestedNavigation.kind) ? null : suggestedNavigation;
        const documents = proposal.documents.map(document => ({ ...document, destination: documentDestination(document.type) }));
        await recordUsageEvent(ctx.db, { practiceId: ctx.practiceId, feature: "agent", sourceKey: `assistant:${randomUUID()}`, model: modelUsageFromSdk(modelId, result.usage) }, { afterCommit: ctx.postCommitEffect });
        await recordScribeAudit(ctx, "drafted", { documents: files.length, textLength: input.text.length });
        const chatId = input.chatId ?? randomUUID();
        const sourceDigests = files.length
          ? files.map(file => createHash("sha256").update(file.data).digest("hex"))
          : previousTurns.at(-1)?.sourceDigests;
        const turns = assistantChatTurnsSchema.parse([...previousTurns, { text: input.text, sourceDigests, patientContextId, hadAttachments: input.files.length > 0, proposal, navigation, identityReviewRequired, documentCoverageIncomplete }]);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        if (input.chatId) await ctx.db.update(assistantChats).set({ turns, updatedAt: now, expiresAt }).where(and(eq(assistantChats.id, chatId), eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id)));
        else await ctx.db.insert(assistantChats).values({ id: chatId, practiceId: ctx.practiceId, createdBy: ctx.user.id, turns, expiresAt });
        // Server-owned capability: model output cannot grant a write operation.
        return { chatId, patientContextId, proposal, documents, sourceDigests, navigation, identityReviewRequired, documentCoverageIncomplete, actions: proposedActions(proposal.requestedActions), capability: "preview_only" as const };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not prepare the proposal. Please try again." });
      }
    }),
});
