import { EvidenceConflict } from "./review-generation";
import { transcriptLines } from "./plan";
import { sourceSentences } from "./clinical-context";
import { assistantModel } from "./model-policy";
import { z } from "zod";
import { generateText, Output } from "ai";
import {
  configuredModel,
  configuredModelId,
  thinkingProviderOptions,
} from "@/lib/agent/runner";
import { modelUsageFromSdk } from "@/lib/ai/model-usage";
import type { ScribeLanguage } from "@/lib/scribe/language";
import { outputLanguageRules } from "./prompts/planning";
import { meaningRules, ordinalRules, type ReviewKind } from "./prompts/meaning";

export const assessment = z
  .object({
    position: z.number().int().positive(),
    verdict: z.enum(["supported", "contradicted", "uncertain"]),
    sources: z.array(z.number().int().positive()).max(100),
  })
  .strict();
const report = z.object({ assessments: z.array(assessment).max(40) }).strict();
export function supportedItems(raw: unknown, count: number, lines: number) {
  const rows = report.parse(raw).assessments;
  if (rows.length !== count)
    throw new EvidenceConflict("Incomplete semantic review");
  return rows.map(
    ({ position, verdict, sources }, i) =>
      position === i + 1 &&
      verdict === "supported" &&
      sources.length > 0 &&
      sources.every((n) => n <= lines),
  );
}

type Original = { body: Uint8Array; mimeType: string };
export function evidenceParts(files: readonly Original[]) {
  return files.flatMap((f, i) => [
    { type: "text" as const, text: "File " + (i + 1) },
    { type: "file" as const, data: f.body, mediaType: f.mimeType },
  ]);
}
export async function classify<T extends z.ZodObject>(
  schema: T,
  system: string,
  data: unknown,
  abortSignal: AbortSignal,
  files: readonly Original[] = [],
) {
  const id = files.length
    ? assistantModel(configuredModelId(), true)
    : configuredModelId();
  const result = await generateText({
    model: configuredModel(id),
    system,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: JSON.stringify(data) },
          ...evidenceParts(files),
        ],
      },
    ],
    output: Output.object({ schema }),
    providerOptions: thinkingProviderOptions(id, "low"),
    abortSignal,
    temperature: 0,
    maxOutputTokens: 4096,
  });
  return {
    output: schema.parse(result.output),
    usage: modelUsageFromSdk(id, result.usage),
  };
}
export async function auditMeaning(
  kind: ReviewKind,
  source: string,
  candidates: readonly unknown[],
  signal = AbortSignal.timeout(30000),
  files: readonly Original[] = [],
  context?: Readonly<Record<string, unknown>>,
  language?: ScribeLanguage,
) {
  const lines =
    kind === "tasks"
      ? transcriptLines(source).map((line) => line.text)
      : sourceSentences(source);
  const sources = [...lines, ...files.map((_, index) => ({ file: index + 1 }))];
  const numbered = (items: readonly unknown[]) =>
    items.map((value, i) => ({ position: i + 1, value }));
  const { output, usage } = await classify(
    report,
    language
      ? `${meaningRules(kind)}
Reject candidates whose generated text or reply violates this rule: ${outputLanguageRules(language)}`
      : meaningRules(kind),
    {
      kind,
      context,
      source: numbered(sources),
      candidates: numbered(candidates),
    },
    signal,
    files,
  );
  return {
    supported: supportedItems(output, candidates.length, sources.length),
    usage,
  };
}
export async function spokenPosition(text: string, type: "patient" | "slot") {
  const { output, usage } = await classify(
    z.object({ position: z.number().int().positive().nullable() }).strict(),
    ordinalRules,
    { text, type },
    AbortSignal.timeout(15000),
  );
  return { position: output.position, usage };
}
