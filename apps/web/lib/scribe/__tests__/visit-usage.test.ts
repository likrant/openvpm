import { afterEach, expect, it, vi } from "vitest";
import { auditVisitUsage } from "../visit-usage";
import type { ScribeContext } from "../guards";
import type { ModelUsage } from "@/lib/ai/model-usage";

afterEach(() => vi.unstubAllEnvs());
it("keeps local estimates separate by clinic and visit, with unknown distinct from zero", async () => {
  const values = vi.fn();
  const ctx = { db: { insert: () => ({ values }) }, practiceId: "clinic", user: { id: "operator" } } as unknown as ScribeContext;
  vi.stubEnv("SCRIBE_VISIT_USAGE", "false");
  await auditVisitUsage(ctx, "A", "note", null);
  expect(values).not.toHaveBeenCalled();
  vi.stubEnv("SCRIBE_VISIT_USAGE", "true");
  for (const [visit, cost] of [["A", null], ["B", 0], ["B", 101]] as const) {
    await auditVisitUsage(ctx, visit, "audio", {
      model: "synthetic-private", inputTokens: 10, estimatedCostMicros: cost,
    } as ModelUsage);
  }
  expect(values.mock.calls.map(([r]) => [r.practiceId, r.entityId, r.changes.estimatedCostMicros]))
    .toEqual([["clinic","A",null], ["clinic","B",0], ["clinic","B",101]]);
  expect(JSON.stringify(values.mock.calls)).not.toContain("synthetic-private");
  values.mockRejectedValueOnce(new Error("synthetic"));
  await expect(auditVisitUsage(ctx,"A","note",null)).resolves.toBeUndefined();
});
