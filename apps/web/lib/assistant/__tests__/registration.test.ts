import { describe, expect, it } from "vitest";
import { mergeSuggestion, registrationPlanSchema, sameIds } from "../registration";

describe("registration review", () => {
  it("preserves a manual change while accepting updated untouched suggestions", () => {
    expect(mergeSuggestion("Мокс", "Мос", "Макс")).toBe("Мокс");
    expect(mergeSuggestion("Мос", "Мос", "Макс")).toBe("Макс");
    expect(mergeSuggestion("", "", "Луна")).toBe("Луна");
  });
  it("rejects an existing patient paired with a new owner", () => {
    expect(registrationPlanSchema.safeParse({ client: { kind: "new", firstName: "Test", lastName: "Owner" }, patient: { kind: "existing", id: "00000000-0000-4000-8000-000000000001" } }).success).toBe(false);
  });
  it("compares complete match snapshots independent of ordering", () => {
    expect(sameIds(["a:hash1", "b:hash2"], ["b:hash2", "a:hash1"])).toBe(true);
    expect(sameIds(["a:hash1"], ["a:hash2"])).toBe(false);
  });
});
