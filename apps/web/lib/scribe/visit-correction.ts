import { auditMeaning } from "../assistant/meaning";
import { correctionPrompt, ownerPrompt } from "../assistant/prompts";
import { checkSource } from "./source-review";
import { generateText, Output } from "ai";
import { z } from "zod";
import { configuredModel, configuredModelId, thinkingProviderOptions } from "@/lib/agent/runner";
import { addModelUsage, modelUsageFromSdk } from "@/lib/ai/model-usage";
import { SOAP_SECTION_MAX_LENGTH } from "@/lib/records/soap-content";
import { soapDraftSchema, type ModelUsageOptions, type SoapDraft } from "@/lib/ai/soap-draft";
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
  if (new Set(parsed.changes.map((change) => change.section)).size !== parsed.changes.length) {
    throw new Error("Duplicate sections in proposed correction");
  }
  if (parsed.question.trim() && parsed.changes.length) {
    throw new Error("A clarification cannot be combined with edits");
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
  const result = await generateText({
    model: configuredModel(),
    output: Output.object({ schema: visitCorrectionSchema }),
    system: correctionPrompt(input.language, visitCorrectionSchema.parse(VISIT_CORRECTION_EXAMPLE)),
    prompt: JSON.stringify({ note: input.note, clinicianCorrection: input.instruction }),
    maxOutputTokens: 4096,
    abortSignal: AbortSignal.timeout(60_000),
    providerOptions: thinkingProviderOptions(modelId, "low"),
  });
  const correction = validateCorrection(result.output);
  if (!correction.changes.length) {
    options.onUsage?.(modelUsageFromSdk(modelId, result.usage));
    return correction;
  }
  const audit = await auditMeaning(
    "note",
    JSON.stringify({ original: input.note, correction: input.instruction }),
    correction.changes,
  );
  options.onUsage?.(addModelUsage(modelUsageFromSdk(modelId, result.usage), audit.usage));
  if (!audit.supported.every(Boolean)) throw Error("Unsupported correction");
  return correction;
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
  const result = await generateText({
    model: configuredModel(),
    output: Output.object({ schema: ownerSummarySchema }),
    system: ownerPrompt(language, ownerSummarySchema.parse(OWNER_SUMMARY_EXAMPLE)),
    prompt: JSON.stringify({ plan }),
    maxOutputTokens: 4096,
    abortSignal: AbortSignal.timeout(60_000),
    providerOptions: thinkingProviderOptions(modelId, "low"),
  });
  const summary = ownerSummarySchema.parse(result.output);
  checkSource(summary.text, plan);
  const audit = await auditMeaning("summary", plan, [summary]);
  options.onUsage?.(addModelUsage(modelUsageFromSdk(modelId, result.usage), audit.usage));
  if (!audit.supported[0]) throw Error("Unsupported summary");
  return summary;
}
