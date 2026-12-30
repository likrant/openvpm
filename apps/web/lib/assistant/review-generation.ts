import { NoObjectGeneratedError, NoOutputGeneratedError } from "ai";
import { ZodError } from "zod";
import type { LanguageModelUsage } from "ai";
import { addModelUsage, modelUsageFromSdk } from "@/lib/ai/model-usage";

// Only repeat generation. Never retry transport failures, locks or persistence.
export async function reviewGeneration<T>(
  modelId: string,
  generate: (retry: boolean) => Promise<{ output: unknown; usage: LanguageModelUsage }>,
  review: (output: unknown) => T,
  retryable: (error: unknown) => boolean,
  verify: (
    value: T,
  ) => Promise<{
    supported: boolean[];
    usage: ReturnType<typeof modelUsageFromSdk>;
  } | null>,
) {
  let usage: ReturnType<typeof modelUsageFromSdk> | undefined;
  async function attempt(retry: boolean) {
    const response = await generate(retry);
    const cost = modelUsageFromSdk(modelId, response.usage);
    usage = usage ? addModelUsage(usage, cost) : cost;
    const value = review(response.output);
    const audit = await verify(value);
    if (!audit) return { value, usage };
    usage = addModelUsage(usage, audit.usage);
    if (!audit.supported.length || !audit.supported.every(Boolean))
      throw new EvidenceConflict();
    return { value, usage };
  }
  try {
    return await attempt(false);
  } catch (error) {
    if (
      !(
        error instanceof EvidenceConflict ||
        error instanceof ZodError ||
        retryable(error) ||
        NoObjectGeneratedError.isInstance(error) ||
        NoOutputGeneratedError.isInstance(error)
      )
    )
      throw error;
    return attempt(true);
  }
}
export class EvidenceConflict extends Error {}
