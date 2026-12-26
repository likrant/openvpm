import { describe, expect, it } from "vitest";
import { handwrittenExample, assistantProposalSchema, decodeAssistantFile, ASSISTANT_FILE_MAX, proposedActions, documentDestination, multipleDocumentIdentities, clearCombinedIdentity, hasIncompleteDocumentCoverage } from "../proposal";

describe("assistant proposal boundary", () => {
  it("keeps historical instructions in the report, without executing registration", () => {
    const parsed = assistantProposalSchema.parse(handwrittenExample);
    expect(parsed.navigation).toBeNull();
    expect(parsed.requestedActions).toEqual(["client.find", "patient.find"]);
    expect(parsed.documents[0]?.uncertainty).toHaveLength(1);
    expect(clearCombinedIdentity(parsed).patient.name).toBeNull();
  });
  const proposal = { reply: "Review", intent: "registration", requestedActions: ["client.create", "patient.create"], owner: { name: null, firstName: null, lastName: null, phone: null }, patient: { name: "Мокс", species: "dog", breed: null, sex: null, age: "2 years" }, documents: [], missing: [], uncertainty: [] };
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
  it("does not combine identities from multiple source documents", () => {
    expect(multipleDocumentIdentities(2, [], [])).toBe(true);
    expect(multipleDocumentIdentities(1, [], [{ role: "assistant", content: JSON.stringify({ documents: [{ fileNumber: 1 }] }) }])).toBe(true);
    expect(multipleDocumentIdentities(0, [], [{ role: "assistant", content: JSON.stringify({ identityReviewRequired: true }) }])).toBe(true);
    expect(multipleDocumentIdentities(1, [], [])).toBe(false);
    expect(clearCombinedIdentity(assistantProposalSchema.parse(proposal)).patient.name).toBeNull();
  });
  it("warns about missing, repeated and out-of-range document numbers", () => {
    expect(hasIncompleteDocumentCoverage(2, [{ fileNumber: 1 }, { fileNumber: 2 }])).toBe(false);
    expect(hasIncompleteDocumentCoverage(2, [{ fileNumber: 1 }])).toBe(true);
    expect(hasIncompleteDocumentCoverage(2, [{ fileNumber: 1 }, { fileNumber: 1 }])).toBe(true);
    expect(hasIncompleteDocumentCoverage(1, [{ fileNumber: 2 }])).toBe(true);
    expect(hasIncompleteDocumentCoverage(0, [])).toBe(false);
  });
  it("preserves a document date as source text without normalizing it", () => {
    const document = { fileNumber: 1, type: "blood_count", title: "Synthetic sample", ownerName: null, patientName: null, sourceDate: "03.04.2022", findings: [], uncertainty: [] };
    expect(assistantProposalSchema.parse({ ...proposal, documents: [document] }).documents[0]?.sourceDate).toBe("03.04.2022");
    expect(assistantProposalSchema.parse({ ...proposal, documents: [{ ...document, sourceDate: null }] }).documents[0]?.sourceDate).toBeNull();
  });
  it("routes supported document types using server-owned rules", () => {
    expect(documentDestination("urinalysis")).toBe("lab_results");
    expect(documentDestination("blood_chemistry")).toBe("lab_results");
    expect(documentDestination("treatment")).toBe("medical_record");
    expect(documentDestination("other")).toBe("unclassified");
  });
  it("checks document bytes and rejects type spoofing or malformed base64", () => {
    const png = Buffer.from([137,80,78,71,13,10,26,10,1]).toString("base64");
    expect(decodeAssistantFile({ mimeType: "image/png", data: png })).toHaveLength(9);
    expect(() => decodeAssistantFile({ mimeType: "application/pdf", data: png })).toThrow();
    expect(() => decodeAssistantFile({ mimeType: "image/png", data: "AAAA!!!!" })).toThrow();
    expect(() => decodeAssistantFile({ mimeType: "image/png", data: "A".repeat(Math.ceil(ASSISTANT_FILE_MAX / 3) * 4 + 4) })).toThrow();
  });
});
