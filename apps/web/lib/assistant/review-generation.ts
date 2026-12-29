import type { LanguageModelUsage } from "ai";
import { addModelUsage, modelUsageFromSdk } from "@/lib/ai/model-usage";

// Only repeat generation. Never retry transport failures, locks or persistence.
export async function reviewGeneration<T>(
  modelId: string,
  generate: () => Promise<{ output: unknown; usage: LanguageModelUsage }>,
  review: (output: unknown) => T,
  retryable: (error: unknown) => boolean,
  verify?: (value: T) => Promise<{ supported: boolean[]; usage: ReturnType<typeof modelUsageFromSdk> }>,
) {
  let usage: ReturnType<typeof modelUsageFromSdk> | undefined;
  async function attempt() {
    const response = await generate();
    const cost = modelUsageFromSdk(modelId, response.usage);
    usage = usage ? addModelUsage(usage, cost) : cost;
    const value = review(response.output);
    if (verify) {
      const audit = await verify(value);
      usage = addModelUsage(usage, audit.usage);
      if (!audit.supported.length || !audit.supported.every(Boolean)) throw new EvidenceConflict();
    }
    return { value, usage };
  }
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof EvidenceConflict) && !retryable(error)) throw error;
    return attempt();
  }
}
export class EvidenceConflict extends Error {}
