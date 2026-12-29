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


describe("owner summary", () => {
  it("validates its own example and rejects missing or unexpected fields", async () => {
    const { ownerSummarySchema, OWNER_SUMMARY_EXAMPLE } = await import("../visit-correction");
    expect(ownerSummarySchema.parse(OWNER_SUMMARY_EXAMPLE)).toEqual(OWNER_SUMMARY_EXAMPLE);
    expect(() => ownerSummarySchema.parse({ text: "Follow up" })).toThrow();
    expect(() => ownerSummarySchema.parse({ text: "Follow up", uncertainty: [], medication: "invented" })).toThrow();
  });
  it("sends only the supplied plan and requires a structured proposal", async () => {
    const { proposeOwnerSummary, OWNER_SUMMARY_EXAMPLE } = await import("../visit-correction");
    mocks.generateText.mockResolvedValueOnce({ output: { text: "Follow up in four days.", uncertainty: [] } });
    const result = await proposeOwnerSummary("Follow up in four days.", "uk");
    expect(result.text).toBe("Follow up in four days.");
    const request = mocks.generateText.mock.calls.at(-1)?.[0];
    expect(JSON.parse(request.prompt)).toEqual({ plan: "Follow up in four days." });
    expect(request.system).toContain(JSON.stringify(OWNER_SUMMARY_EXAMPLE));
    mocks.generateText.mockResolvedValueOnce({ output: { text: "Incomplete" } });
    await expect(proposeOwnerSummary("test plan", "uk")).rejects.toThrow();
  });
});

vi.mock("@/lib/assistant/meaning",()=>({auditMeaning:async (_kind:string,_source:string,items:unknown[])=>({supported:items.map(()=>true),usage:{}})}));
