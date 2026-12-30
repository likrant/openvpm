import {speechLanguageName} from "@/lib/assistant/spoken-language";
import {spokenPosition} from "@/lib/assistant/meaning";
import { auditVisitUsage } from "@/lib/scribe/visit-usage";
import { nextAuthSecret } from "@/lib/auth-secret";
import { recoveryInput, recoverCorrection } from "@/lib/scribe/correction-recovery";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { captureSessions, practices, soapNotes, clinicalRecordCorrections } from "@openpims/db";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import { AgentNotConfiguredError, isAgentConfigured } from "@/lib/agent";
import { SoapDraftUnavailableError, soapDraftSchema } from "@/lib/ai/soap-draft";
import { proposeVisitCorrection, proposeOwnerSummary } from "@/lib/scribe/visit-correction";
import { soapSectionText } from "@/lib/records/soap-content";
import { readHostedAiAccess } from "@/lib/billing/ai-access";
import { addModelUsage,type ModelUsage } from "@/lib/ai/model-usage";
import {
  clinicalTextInput,
  optionalClinicalTextInput,
} from "@/lib/records/clinical-inputs";
import {
  base64ToBytes,
  inspectScribeWav,
  SCRIBE_SEGMENT_MAX_BASE64_LENGTH,
} from "@/lib/scribe/audio";
import {
  canUseScribeRole,
  scribePracticeEnabled,
  scribeRolloutEnabled,
} from "@/lib/scribe/availability";
import { draftScribeNote } from "@/lib/scribe/draft";
import { SCRIBE_LANGUAGES } from "@/lib/scribe/language";
import { loadScribeVocabulary } from "@/lib/scribe/vocabulary";
import {
  activePracticeWhere,
  assertMayCallProvider,
  practiceNotFound,
  scribeRecordingPreviewKey,
  recordScribeAudit,
  scribeClinicAllowed,
  scribeNotAvailable,
  type ScribeContext,
} from "@/lib/scribe/guards";
import {
  assertRecordingMayContinue,
  draftVisitNote,
  meterRecordedAudio,
  recordScribeDraftUsage,
  requireOpenVisit,
  transcribeIntoVisit,
} from "@/lib/scribe/visit";
import {
  draftFromOwnRecording,
  findRecording,
  openRecording,
} from "@/lib/scribe/recordings";
import {
  activePhoneLink,
  clearVisitTranscript,
  endPhoneLinks,
  findScribeVisit,
  listVisitSegments,
  purgePracticeScribeData,
  SCRIBE_PHONE_LINK_TTL_MS,
  scribeVisitState,
} from "@/lib/scribe/visit-store";
import { generateCaptureToken } from "@/lib/consult/tokens";
import { appBaseUrl } from "@/lib/app-url";
import {
  SCRIBE_PATIENT_NAME_MAX_LENGTH,
  SCRIBE_SPECIES_MAX_LENGTH,
  SCRIBE_TRANSCRIPT_MAX_LENGTH,
  SCRIBE_CORRECTION_MAX_LENGTH,
} from "@/lib/scribe/policy";
import {
  isScribeAudioConfigured,
  SCRIBE_PREVIOUS_TAIL_MAX_LENGTH,
  ScribeAudioUnsupportedError,
  speechServerUrl,
  transcribeScribeSegment,
} from "@/lib/scribe/transcribe";

const UNAVAILABLE = {
  available: false,
  enabled: false,
  canManage: false,
  configured: false,
  canRecord: false,
  aiBlocked: null,
} as const;

/**
 * A live recording sends two or three parts a minute; an uploaded file sends
 * its parts as fast as they are transcribed. Cost is metered by the length of
 * the audio, so this only has to stop a runaway page.
 */
const TRANSCRIBE_RATE_LIMIT = 30;
const DRAFT_RATE_LIMIT = 10;

/**
 * A visit as the chart names it. The patient is checked against the visit,
 * so a recording, draft or phone link can only belong to the chart it was
 * started from. A chart opened before an update doesn't name the patient, and
 * must still be able to finish its note.
 */
const visitInput = z
  .object({
    appointmentId: z.string().guid(),
    patientId: z.string().guid().optional(),
  })
  .strict();

/** Both gates (deployment switch and the clinic's opt-in), no provider call. */
async function assertScribeOpen(ctx: ScribeContext) {
  if (!scribeRolloutEnabled() || !scribeClinicAllowed(ctx.practiceId)) {
    throw scribeNotAvailable();
  }
  const [practice] = await ctx.db
    .select({ settings: practices.settings })
    .from(practices)
    .where(activePracticeWhere(ctx.practiceId))
    .limit(1);
  if (!practice) throw practiceNotFound();
  if (!scribePracticeEnabled(practice.settings)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Scribe is not turned on for this clinic.",
    });
  }
}

function readSegmentAudio(audio: string): {
  wav: Uint8Array;
  durationSeconds: number;
} {
  const wav = base64ToBytes(audio);
  const inspection = wav ? inspectScribeWav(wav) : null;
  if (!wav || !inspection?.ok) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That recording could not be read. Record it again.",
    });
  }
  return { wav, durationSeconds: inspection.durationSeconds };
}

export const scribeRouter = createRouter({
  /**
   * What the sidebar and the Scribe page may show. `available` is the
   * deployment switch plus role; `enabled` is the clinic's own opt-in;
   * `canRecord` says whether an audio-capable model is configured.
   */
  availability: protectedProcedure.query(async ({ ctx }) => {
    if (
      !scribeRolloutEnabled() ||
      !scribeClinicAllowed(ctx.practiceId) ||
      !canUseScribeRole(ctx.user.role)
    ) {
      return UNAVAILABLE;
    }
    const [practice] = await ctx.db
      .select({ settings: practices.settings })
      .from(practices)
      .where(activePracticeWhere(ctx.practiceId))
      .limit(1);
    if (!practice) throw practiceNotFound();
    // On the hosted service a clinic's plan can hold AI back (a trial without
    // a card, a lapsed subscription). Say so before anyone records a visit,
    // rather than when the first part of the recording is refused.
    const aiAccess = await readHostedAiAccess(ctx.db, ctx.practiceId);
    const aiBlocked =
      aiAccess && !aiAccess.allowed
        ? {
            needsCard: aiAccess.reason === "billing_setup_required",
            message: aiAccess.message ?? "OpenVPM AI is not available.",
          }
        : null;
    return {
      available: true,
      enabled: scribePracticeEnabled(practice.settings),
      canManage: ctx.user.role === "admin",
      configured: isAgentConfigured(),
      canRecord: isAgentConfigured() && isScribeAudioConfigured(),
      aiBlocked,
    };
  }),

  /** A clinic administrator turns Scribe on or off for their own clinic. */
  setEnabled: protectedProcedure
    .use(requireRole("admin"))
    .input(z.object({ enabled: z.boolean() }).strict())
    .mutation(async ({ ctx, input }) => {
      if (!scribeRolloutEnabled() || !scribeClinicAllowed(ctx.practiceId)) {
        throw scribeNotAvailable();
      }
      const patch = JSON.stringify({ scribe: { enabled: input.enabled } });
      const [updated] = await ctx.db
        .update(practices)
        .set({
          // Merge in the database so a concurrent settings write is not lost.
          settings: sql`coalesce(${practices.settings}, '{}'::jsonb) || ${patch}::jsonb`,
        })
        .where(activePracticeWhere(ctx.practiceId))
        .returning({ settings: practices.settings });
      if (!updated) throw practiceNotFound();
      const enabled = scribePracticeEnabled(updated.settings);
      // Turning Scribe off deletes what it was holding for this clinic.
      if (!enabled) await purgePracticeScribeData(ctx.db, ctx.practiceId);
      return { enabled };
    }),

  /**
   * Turn one short segment of a visit recording into text. The audio is held
   * in memory for this call only and is never stored.
   *
   * Like `draftFromTranscript`, this path is excluded from the generic
   * mutation audit in `../trpc`: the input is the recording itself.
   */
  transcribeSegment: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(
      z
        .object({
          audio: z.string().min(1).max(SCRIBE_SEGMENT_MAX_BASE64_LENGTH),
          language: z.enum(SCRIBE_LANGUAGES).optional(),
          spokenLanguage:z.string().length(2).refine(code=>!!speechLanguageName(code)).optional(),
          picker: z.enum(["patient","slot"]).optional(),
          /** Names the recording this part belongs to (chosen by the page). */
          recordingKey: z.string().uuid(),
          previousTail: z
            .string()
            .max(SCRIBE_PREVIOUS_TAIL_MAX_LENGTH)
            .optional(),
          patientName: optionalClinicalTextInput(
            "Patient name",
            SCRIBE_PATIENT_NAME_MAX_LENGTH,
          ),
          species: optionalClinicalTextInput(
            "Species",
            SCRIBE_SPECIES_MAX_LENGTH,
          ),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const { wav, durationSeconds } = readSegmentAudio(input.audio);
      const recording = {
        appointmentId: null,
        recordingKey: input.recordingKey,
        source: "browser" as const,
      };
      await assertRecordingMayContinue(ctx, recording);

      await assertMayCallProvider(ctx, {
        name: "scribe-transcribe",
        perMinute: TRANSCRIBE_RATE_LIMIT,
        message: "Recording is ahead of transcription. It will catch up shortly.",
        unit: "scribe_minute",
        previewKey: scribeRecordingPreviewKey(input.recordingKey),
      });

      let text: string;
      let model: ModelUsage | null = null;
      try {
        text = await transcribeScribeSegment(
          {
            wav,
            language: input.language,
            spokenLanguage:input.spokenLanguage,
            previousTail: input.previousTail,
            patientName: input.patientName,
            species: input.species,
            vocabulary: speechServerUrl() ? await loadScribeVocabulary(ctx.db, ctx.practiceId) : undefined,
          },
          { onUsage: (usage) => (model = usage) },
        );
      } catch (e) {
        if (
          e instanceof AgentNotConfiguredError ||
          e instanceof ScribeAudioUnsupportedError
        ) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: e.message,
          });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not transcribe that part of the recording.",
        });
      }

      const selection = input.picker && text ? await spokenPosition(text,input.picker) : null;
      if(selection) model=model ? addModelUsage(model,selection.usage) : selection.usage;
      // Metered by how much audio the server itself measured.
      await meterRecordedAudio(ctx, {
        ...recording,
        seconds: durationSeconds,
        model,
      });

      return { text, position:selection?.position };
    }),

  /**
   * Draft a SOAP note from a visit transcript. Nothing is saved to a chart:
   * the clinician reviews the draft and copies it where it belongs.
   *
   * This path is excluded from the generic mutation audit in `../trpc` so the
   * transcript never lands in the audit trail; a content-free entry is written
   * here instead.
   */
  draftFromTranscript: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(
      z
        .object({
          transcript: clinicalTextInput(
            "Visit transcript",
            SCRIBE_TRANSCRIPT_MAX_LENGTH,
          ),
          patientName: optionalClinicalTextInput(
            "Patient name",
            SCRIBE_PATIENT_NAME_MAX_LENGTH,
          ),
          species: optionalClinicalTextInput(
            "Species",
            SCRIBE_SPECIES_MAX_LENGTH,
          ),
          /**
           * The recording the transcript came from, if any. A note drafted
           * from a Scribe recording is part of Scribe; one drafted from a
           * pasted or typed transcript is an AI action.
           */
          recordingKey: z.string().uuid().optional(),
          language: z.enum(SCRIBE_LANGUAGES).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const { recordingKey, ...draftInput } = input;
      const fromRecording = recordingKey
        ? draftFromOwnRecording(
            await findRecording(ctx.db, ctx.practiceId, recordingKey),
            ctx.user.id,
          )
        : false;
      const call = await assertMayCallProvider(ctx, {
        name: "scribe-draft",
        perMinute: DRAFT_RATE_LIMIT,
        message: "Too many drafts at once. Wait a minute and try again.",
        // A draft from the person's own recording is part of Scribe.
        ...(fromRecording ? {} : { unit: "ai_action" as const }),
        // ...and in a preview it shares that recording's AI action.
        ...(fromRecording && recordingKey
          ? {
              includedDraftOf: recordingKey,
              previewKey: scribeRecordingPreviewKey(recordingKey),
            }
          : {}),
      });

      let draft;
      let model: ModelUsage | null = null;
      try {
        draft = await draftScribeNote(
          {
            ...draftInput,
            vocabulary: await loadScribeVocabulary(ctx.db, ctx.practiceId),
          },
          { onUsage: (usage) => (model = usage) },
        );
      } catch (e) {
        await call.failed(e);
        if (e instanceof AgentNotConfiguredError) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: e.message,
          });
        }
        if (e instanceof SoapDraftUnavailableError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not draft the note. Try again.",
        });
      }

      // No-op on self-host.
      await recordScribeDraftUsage(ctx, { fromRecording, model });
      await recordScribeAudit(ctx, "drafted", {
        transcriptCharacters: input.transcript.length,
      });

      return draft;
    }),
  // ---------------------------------------------------------------------------
  // Scribe inside a visit. The transcript belongs to the visit (appointment),
  // is drafted into that visit's SOAP note, and is deleted when the note is
  // finalized.
  // ---------------------------------------------------------------------------

  /** The visit's transcript so far, and whether a phone is recording it. */
  visitTranscript: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .input(visitInput)
    .query(async ({ ctx, input }) => {
      await assertScribeOpen(ctx);
      const visit = await findScribeVisit(
        ctx.db,
        ctx.practiceId,
        input.appointmentId,
        input.patientId,
      );
      if (!visit) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Visit not found." });
      }
      const [segments, phone, state] = await Promise.all([
        listVisitSegments(ctx.db, ctx.practiceId, visit.id),
        activePhoneLink(ctx.db, ctx.practiceId, visit.id),
        scribeVisitState(ctx.db, ctx.practiceId, visit.id),
      ]);
      const phoneDevice = phone
        ? await findRecording(ctx.db, ctx.practiceId, phone.id)
        : null;
      return {
        /** "open", or why Scribe cannot record this visit right now. */
        state,
        segments: segments.map((segment) => ({
          id: segment.id,
          text: segment.text,
          source: segment.source,
        })),
        phoneRecording: phone
          ? {
              expiresAt: phone.expiresAt,
              /** A phone has opened the link; the code is no longer needed. */
              connected: Boolean(phoneDevice?.deviceKeyHash),
            }
          : null,
      };
    }),

  /** One part of a recording made in the chart on this computer. */
  transcribeVisitSegment: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(
      visitInput.extend({
        language: z.enum(SCRIBE_LANGUAGES).optional(),
        clientKey: z.string().uuid(),
        recordingKey: z.string().uuid(),
        audio: z.string().min(1).max(SCRIBE_SEGMENT_MAX_BASE64_LENGTH),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { wav, durationSeconds } = readSegmentAudio(input.audio);
      return transcribeIntoVisit(ctx, {
        appointmentId: input.appointmentId,
        patientId: input.patientId,
        clientKey: input.clientKey,
        language: input.language,
        recordingKey: input.recordingKey,
        wav,
        durationSeconds,
        source: "browser",
      });
    }),

  /** Draft the visit's SOAP note from its transcript and chart. */
  draftVisitNote: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(visitInput.extend({ language: z.enum(SCRIBE_LANGUAGES).optional() }))
    .mutation(async ({ ctx, input }) =>
      draftVisitNote(ctx, input.appointmentId, input.patientId, input.language),
    ),

  correctionRecovery: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(recoveryInput)
    .mutation(async ({ ctx, input }) => {
      const visit = await requireOpenVisit(ctx, input.appointmentId);
      if (visit.patientId !== input.patientId) throw new TRPCError({ code: "NOT_FOUND" });
      const secret = nextAuthSecret();
      if (!secret) throw new TRPCError({ code: "PRECONDITION_FAILED" });
      try {
        return recoverCorrection(input, ctx.practiceId, ctx.user.id, secret);
      } catch {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Correction unavailable." });
      }
    }),

  /** A proposed correction only; the existing SOAP editor owns persistence. */
  proposeVisitCorrection: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(z.object({
      appointmentId: z.string().guid(),
      patientId: z.string().guid(),
      note: soapDraftSchema,
      instruction: z.string().trim().min(1).max(SCRIBE_CORRECTION_MAX_LENGTH),
      language: z.enum(SCRIBE_LANGUAGES),
    }).strict())
    .mutation(async ({ ctx, input }) => {
      const visit = await requireOpenVisit(ctx, input.appointmentId);
      if (visit.patientId !== input.patientId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Visit not found for this patient." });
      }
      await assertMayCallProvider(ctx, { name: "scribe-correction", perMinute: DRAFT_RATE_LIMIT,
        message: "Too many requests. Wait a minute and try again.", unit: "ai_action" });
      let model: ModelUsage | null = null;
      try {
        const proposal = await proposeVisitCorrection(input, { onUsage: (usage) => { model = usage; } });
        await recordScribeDraftUsage(ctx, { fromRecording: false, model });
        await auditVisitUsage(ctx, visit.id, "correction", model);
        await recordScribeAudit(ctx, "drafted", { correctionCharacters: input.instruction.length }, visit.id);
        return proposal;
      } catch {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not prepare the correction. Try again." });
      }
    }),

  /** Suggest owner-facing wording from one current signed visit plan. */
  proposeOwnerSummary: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(z.object({ appointmentId: z.string().guid(), patientId: z.string().guid(), language: z.enum(SCRIBE_LANGUAGES) }).strict())
    .mutation(async ({ ctx, input }) => {
      await assertScribeOpen(ctx);
      const visit = await findScribeVisit(ctx.db, ctx.practiceId, input.appointmentId);
      if (!visit || visit.patientId !== input.patientId) throw new TRPCError({ code: "NOT_FOUND", message: "Visit not found for this patient." });
      const loadPlan = async () => {
        const rows = await ctx.db.select({ id: soapNotes.id, plan: soapNotes.plan }).from(soapNotes)
          .leftJoin(clinicalRecordCorrections, and(eq(clinicalRecordCorrections.soapNoteId, soapNotes.id), eq(clinicalRecordCorrections.practiceId, ctx.practiceId)))
          .where(and(eq(soapNotes.practiceId, ctx.practiceId), eq(soapNotes.patientId, input.patientId), eq(soapNotes.appointmentId, input.appointmentId), eq(soapNotes.status, "finalized"), isNull(soapNotes.deletedAt), isNull(clinicalRecordCorrections.id))).limit(2);
        if (rows.length !== 1) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Select one current signed visit note before preparing instructions." });
        const row = rows[0]!;
        const plan = soapSectionText(row.plan);
        if (!plan) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "The signed visit note has no plan." });
        return { id: row.id, plan };
      };
      const source = await loadPlan();
      await assertMayCallProvider(ctx, { name: "scribe-owner-summary", perMinute: DRAFT_RATE_LIMIT, message: "Too many requests. Wait a minute and try again.", unit: "ai_action" });
      let model: ModelUsage | null = null;
      let proposal;
      try { proposal = await proposeOwnerSummary(source.plan, input.language, { onUsage: usage => { model = usage; } }); }
      catch { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not prepare owner instructions." }); }
      await recordScribeDraftUsage(ctx, { fromRecording: false, model });
      const latest = await loadPlan();
      if (latest.id !== source.id || latest.plan !== source.plan) throw new TRPCError({ code: "CONFLICT", message: "The signed source changed. Prepare the instructions again." });
      await auditVisitUsage(ctx, visit.id, "instructions", model);
      await recordScribeAudit(ctx, "drafted", { ownerSummary: 1 }, visit.id);
      return { ...proposal, sourcePlan: source.plan, sourceId: source.id };
    }),

  /** Throw away the visit's transcript and stop any phone recording. */
  clearVisitTranscript: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .input(visitInput)
    .mutation(async ({ ctx, input }) => {
      const visit = await findScribeVisit(
        ctx.db,
        ctx.practiceId,
        input.appointmentId,
        input.patientId,
      );
      if (!visit) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Visit not found." });
      }
      await clearVisitTranscript(ctx.db, ctx.practiceId, visit.id);
      return { cleared: true };
    }),

  /**
   * A link for recording this visit on a phone. Opening a new one closes any
   * earlier link for the visit, so only one phone records at a time.
   */
  startPhoneRecording: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(visitInput)
    .mutation(async ({ ctx, input }) => {
      await assertScribeOpen(ctx);
      if (!isScribeAudioConfigured()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Recording needs an AI model that accepts audio.",
        });
      }
      const visit = await requireOpenVisit(
        ctx,
        input.appointmentId,
        input.patientId,
      );
      await endPhoneLinks(ctx.db, ctx.practiceId, visit.id);
      const token = generateCaptureToken();
      const expiresAt = new Date(Date.now() + SCRIBE_PHONE_LINK_TTL_MS);
      const [link] = await ctx.db
        .insert(captureSessions)
        .values({
          practiceId: ctx.practiceId,
          patientId: visit.patientId,
          appointmentId: visit.id,
          createdBy: ctx.user.id,
          token,
          expiresAt,
          purpose: "scribe",
        })
        .returning({ id: captureSessions.id });
      // The link is its own recording: one phone, one running audio total.
      await openRecording(ctx.db, {
        practiceId: ctx.practiceId,
        userId: ctx.user.id,
        appointmentId: visit.id,
        recordingKey: link!.id,
        source: "phone",
      });
      return { url: `${appBaseUrl()}/scribe-capture/${token}`, expiresAt };
    }),

  /** Stop accepting recordings from the visit's phone link. */
  endPhoneRecording: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .input(z.object({ appointmentId: z.string().guid() }).strict())
    .mutation(async ({ ctx, input }) => {
      await endPhoneLinks(ctx.db, ctx.practiceId, input.appointmentId);
      return { ended: true };
    }),
});
