import { auditMeaning } from "../assistant/meaning";
import { correctionPrompt, ownerPrompt } from "../assistant/prompts";
import {
  EvidenceConflict,
  reviewGeneration,
} from "../assistant/review-generation";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  configuredModel,
  configuredModelId,
  thinkingProviderOptions,
} from "@/lib/agent/runner";
import { SOAP_SECTION_MAX_LENGTH } from "@/lib/records/soap-content";
import {
  soapDraftSchema,
  type ModelUsageOptions,
  type SoapDraft,
} from "@/lib/ai/soap-draft";
import { type ScribeLanguage } from "./language";

/** One contract provides runtime validation, the inferred type and the prompt example. */
export const visitCorrectionSchema = z
  .object({
    changes: z
      .array(
        z
          .object({
            section: soapDraftSchema.keyof(),
            text: z.string().max(SOAP_SECTION_MAX_LENGTH),
          })
          .strict(),
      )
      .max(Object.keys(soapDraftSchema.shape).length),
    question: z.string().max(1000),
  })
  .strict();
export type VisitCorrection = z.infer<typeof visitCorrectionSchema>;
export const VISIT_CORRECTION_EXAMPLE = {
  changes: [{ section: "subjective", text: "<corrected section>" }],
  question: "",
} satisfies VisitCorrection;

export function validateCorrection(value: unknown): VisitCorrection {
  const parsed = visitCorrectionSchema.parse(value);
  if (
    new Set(parsed.changes.map((change) => change.section)).size !==
    parsed.changes.length
  ) {
    throw new EvidenceConflict("Duplicate sections in proposed correction");
  }
  if (parsed.question.trim() && parsed.changes.length) {
    throw new EvidenceConflict("A clarification cannot be combined with edits");
  }
  return parsed;
}

export async function proposeVisitCorrection(
  input: {
    note: SoapDraft;
    instruction: string;
    language: ScribeLanguage;
  },
  options: ModelUsageOptions = {},
): Promise<VisitCorrection> {
  const modelId = configuredModelId();
  const abortSignal = AbortSignal.timeout(60_000);
  const { value, usage } = await reviewGeneration(
    modelId,
    () =>
      generateText({
        model: configuredModel(),
        output: Output.object({ schema: visitCorrectionSchema }),
        system: correctionPrompt(
          input.language,
          visitCorrectionSchema.parse(VISIT_CORRECTION_EXAMPLE),
        ),
        prompt: JSON.stringify({
          note: input.note,
          clinicianCorrection: input.instruction,
        }),
        maxOutputTokens: 4096,
        abortSignal,
        providerOptions: thinkingProviderOptions(modelId, "low"),
      }),
    (output) => validateCorrection(output),
    () => false,
    async (value) =>
      value.changes.length
        ? auditMeaning(
            "note",
            JSON.stringify({
              original: input.note,
              correction: input.instruction,
            }),
            value.changes,
            abortSignal,
            [],
            undefined,
            input.language,
          )
        : null,
  );
  options.onUsage?.(usage);
  return value;
}

/** Shared contract for the provider output, runtime validation and prompt example. */
export const ownerSummarySchema = z
  .object({
    text: z.string().max(8000),
    uncertainty: z.array(z.string().max(500)).max(8),
  })
  .strict();
export type OwnerSummary = z.infer<typeof ownerSummarySchema>;
export const OWNER_SUMMARY_EXAMPLE = {
  text: "<owner-facing wording based only on the supplied plan>",
  uncertainty: [],
} satisfies OwnerSummary;

export async function proposeOwnerSummary(
  plan: string,
  language: ScribeLanguage,
  options: ModelUsageOptions = {},
): Promise<OwnerSummary> {
  const modelId = configuredModelId();
  const abortSignal = AbortSignal.timeout(60_000);
  const { value, usage } = await reviewGeneration(
    modelId,
    () =>
      generateText({
        model: configuredModel(),
        output: Output.object({ schema: ownerSummarySchema }),
        system: ownerPrompt(
          language,
          ownerSummarySchema.parse(OWNER_SUMMARY_EXAMPLE),
        ),
        prompt: JSON.stringify({ plan }),
        maxOutputTokens: 4096,
        abortSignal,
        providerOptions: thinkingProviderOptions(modelId, "low"),
      }),
    (output) => ownerSummarySchema.parse(output),
    () => false,
    async (value) => auditMeaning("summary", plan, [value], abortSignal, [], undefined, language),
  );
  options.onUsage?.(usage);
  return value;
}
