import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("ai", () => ({ generateText: mocks.generateText, Output: { object: (input: unknown) => input } }));
vi.mock("@/lib/agent/runner", () => ({ configuredModel: () => "test", configuredModelId: () => "test", thinkingProviderOptions: () => ({}) }));
const { validateCorrection, visitCorrectionSchema, VISIT_CORRECTION_EXAMPLE, proposeVisitCorrection } = await import("../visit-correction");

describe("visit correction proposal", () => {
  it("keeps the prompt example and runtime contract consistent", () => {
    expect(visitCorrectionSchema.parse(VISIT_CORRECTION_EXAMPLE)).toEqual(VISIT_CORRECTION_EXAMPLE);
    expect(validateCorrection(VISIT_CORRECTION_EXAMPLE)).toEqual(VISIT_CORRECTION_EXAMPLE);
  });
  it("rejects unknown sections, missing fields, duplicate sections and mixed clarification", () => {
    expect(() => validateCorrection({ changes: [{ section: "patient", text: "x" }], question: "" })).toThrow();
    expect(() => validateCorrection({ changes: [] })).toThrow();
    expect(() => validateCorrection({ changes: [{ section: "plan", text: "x" }, { section: "plan", text: "y" }], question: "" })).toThrow();
    expect(() => validateCorrection({ changes: [{ section: "plan", text: "x" }], question: "Which?" })).toThrow();
  });
  it("passes only the supplied note and correction to the model and returns a proposal", async () => {
    const note = { subjective: "Cough for three days.", objective: "", assessment: "", plan: "" };
    mocks.generateText.mockResolvedValue({ output: { changes: [{ section: "subjective", text: "Cough for four days." }], question: "" } });
    const result = await proposeVisitCorrection({ note, instruction: "Four days, not three", language: "uk" });
    expect(result.changes[0]?.text).toBe("Cough for four days.");
    const request = mocks.generateText.mock.calls.at(-1)?.[0];
    expect(JSON.parse(request.prompt)).toEqual({ note, clinicianCorrection: "Four days, not three" });
    expect(request.system).toContain(JSON.stringify(VISIT_CORRECTION_EXAMPLE));
    expect(request.system).toContain("Never infer or invent");
  });
});
