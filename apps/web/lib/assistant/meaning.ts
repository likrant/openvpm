import { z } from "zod";
import { generateText, Output } from "ai";
import { configuredModel, configuredModelId, thinkingProviderOptions } from "@/lib/agent/runner";
import { modelUsageFromSdk } from "@/lib/ai/model-usage";
import { meaningRules, ordinalRules } from "./prompts/meaning";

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
  if (rows.length !== count) throw Error("Incomplete semantic review");
  return rows.map(
    ({ position, verdict, sources }, i) =>
      position === i + 1 && verdict === "supported" && sources.length > 0 && sources.every((n) => n <= lines),
  );
}

async function classify<T extends z.ZodObject>(
  schema: T,
  system: string,
  data: unknown,
  abortSignal: AbortSignal,
) {
  const id = configuredModelId();
  const result = await generateText({
    model: configuredModel(),
    system,
    prompt: JSON.stringify(data),
    output: Output.object({ schema }),
    providerOptions: thinkingProviderOptions(id, "low"),
    abortSignal,
    temperature: 0,
    maxOutputTokens: 4096,
  });
  return { output: schema.parse(result.output), usage: modelUsageFromSdk(id, result.usage) };
}
export async function auditMeaning(
  kind: "note" | "summary" | "tasks" | "actions",
  source: string,
  candidates: readonly unknown[],
  signal = AbortSignal.timeout(30000),
) {
  const lines = source
    .split(/\r?\n|(?<=[.!?;])\s+|(?<=[。！？])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const numbered = (items: readonly unknown[]) => items.map((value, i) => ({ position: i + 1, value }));
  const { output, usage } = await classify(
    report,
    meaningRules,
    { kind, source: numbered(lines), candidates: numbered(candidates) },
    signal,
  );
  return { supported: supportedItems(output, candidates.length, lines.length), usage };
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
