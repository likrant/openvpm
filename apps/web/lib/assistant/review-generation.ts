import type { LanguageModelUsage } from "ai";
import { addModelUsage, modelUsageFromSdk } from "@/lib/ai/model-usage";

// Only repeat generation. Never retry transport failures, locks or persistence.
export async function reviewGeneration<T>(
  modelId: string,
  generate: () => Promise<{ output: unknown; usage: LanguageModelUsage }>,
  review: (output: unknown) => T,
  retryable: (error: unknown) => boolean,
) {
  const first = await generate();
  const usage = modelUsageFromSdk(modelId, first.usage);
  const output = first.output;
  try {
    return { value: review(output), usage };
  } catch (error) {
    if (!retryable(error)) throw error;
  }
  const second = await generate();
  return {
    value: review(second.output),
    usage: addModelUsage(usage, modelUsageFromSdk(modelId, second.usage)),
  };
}
