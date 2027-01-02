import { auditLog } from "@openpims/db";
import type { ModelUsage } from "@/lib/ai/model-usage";
import type { ScribeContext } from "./guards";

type Operation = "audio" | "note" | "correction" | "instructions";

// Local operator diagnostics only. A successful provider invocation is distinct
// from an idempotent replay, which returns before reaching these call sites.
export async function auditVisitUsage(
  ctx: ScribeContext, appointmentId: string, operation: Operation, model: ModelUsage | null,
) {
  if (process.env.SCRIBE_VISIT_USAGE !== "true") return;
  const count = (n: number | null | undefined) =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
  try {
    await ctx.db.insert(auditLog).values({
      practiceId: ctx.practiceId, userId: ctx.user.id, entityType: "scribe_usage",
      entityId: appointmentId, action: operation,
      changes: {
        version: 1,
        inputTokens: count(model?.inputTokens),
        cachedInputTokens: count(model?.cachedInputTokens),
        outputTokens: count(model?.outputTokens),
        thinkingTokens: count(model?.thinkingTokens),
        estimatedCostMicros: count(model?.estimatedCostMicros),
      },
    });
  } catch {
    console.warn("[scribe] visit usage unavailable");
  }
}
