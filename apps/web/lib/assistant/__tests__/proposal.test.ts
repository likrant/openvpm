import { describe, expect, it } from "vitest";
import { assistantProposalSchema, decodeAssistantFile, ASSISTANT_FILE_MAX, proposedActions } from "../proposal";

describe("assistant proposal boundary", () => {
  const proposal = { reply: "Review", intent: "registration", requestedActions: ["client.create", "patient.create"], owner: { name: null, phone: null }, patient: { name: "Мокс", species: "dog", breed: null, sex: null, age: "2 years" }, missing: [], uncertainty: [] };
  it("accepts a bounded structured proposal with unknown values", () => {
    expect(assistantProposalSchema.parse(proposal).patient.age).toBe("2 years");
  });
  it("rejects additional model-supplied operations and unknown intents", () => {
    expect(assistantProposalSchema.safeParse({ ...proposal, execute: true }).success).toBe(false);
    expect(assistantProposalSchema.safeParse({ ...proposal, intent: "delete_patient" }).success).toBe(false);
  });
  it("never turns a suggested operation into an executable write", () => {
    expect(proposedActions(["client.create", "patient.create"])).toEqual([{ id: "client.create", executable: false, reason: "not_implemented" }, { id: "patient.create", executable: false, reason: "not_implemented" }]);
    expect(proposedActions([])).toEqual([]);
    expect(proposedActions(["patient.create", "patient.create"]).map(a => a.id)).toEqual(["patient.create"]);
  });
  it("checks document bytes and rejects type spoofing or malformed base64", () => {
    const png = Buffer.from([137,80,78,71,13,10,26,10,1]).toString("base64");
    expect(decodeAssistantFile({ mimeType: "image/png", data: png })).toHaveLength(9);
    expect(() => decodeAssistantFile({ mimeType: "application/pdf", data: png })).toThrow();
    expect(() => decodeAssistantFile({ mimeType: "image/png", data: "AAAA!!!!" })).toThrow();
    expect(() => decodeAssistantFile({ mimeType: "image/png", data: "A".repeat(Math.ceil(ASSISTANT_FILE_MAX / 3) * 4 + 4) })).toThrow();
  });
});
