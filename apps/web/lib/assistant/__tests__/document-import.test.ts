import { describe, expect, it } from "vitest";
import { ASSISTANT_FILE_MAX } from "../proposal";
import { hasDocumentValues, documentChartText, documentImportPlanSchema } from "../document-import";
const plan = { patientId: "eb395cf2-ce73-4598-8eb2-17a0e4319236", destination: "lab_results", language: "en", title: "Synthetic", sourceDate: "03.04.2022", findings: [{ label: "pH", value: "6.5?", unit: "", reference: "5–7", page: 1 }], uncertainty: "Verify writing" };
describe("document import plan", () => {
  it("compares only documents with actual values", () => {
    const parsed = documentImportPlanSchema.parse(plan);
    expect(hasDocumentValues(parsed)).toBe(true);
    expect(hasDocumentValues({ ...parsed, findings: [] })).toBe(false);
    expect(hasDocumentValues({ ...parsed, findings: [{ ...parsed.findings[0], value: "  " }] })).toBe(false);
    expect(hasDocumentValues({ ...parsed, findings: [{ ...parsed.findings[0], value: "0" }] })).toBe(true);
  });
  it("uses the same byte limit as the upload decoder", () => {
    const original = { mimeType: "image/jpeg", sha256: "a".repeat(64), size: ASSISTANT_FILE_MAX };
    expect(documentImportPlanSchema.safeParse({ ...plan, original }).success).toBe(true);
    expect(documentImportPlanSchema.safeParse({ ...plan, original: { ...original, size: original.size + 1 } }).success).toBe(false);
  });
  it("preserves source dates, values, reference text and uncertainty", () => {
    const parsed = documentImportPlanSchema.parse(plan);
    expect(documentChartText(parsed)).toContain("03.04.2022");
    expect(documentChartText(parsed)).toContain("6.5?");
    expect(documentChartText(parsed)).toContain("5–7");
    expect(documentChartText(parsed)).toContain("Verify writing");
  });
  it("rejects unknown actions, missing patients and overlong lab fields", () => {
    expect(documentImportPlanSchema.safeParse({ ...plan, action: "delete" }).success).toBe(false);
    expect(documentImportPlanSchema.safeParse({ ...plan, patientId: "" }).success).toBe(false);
    expect(documentImportPlanSchema.safeParse({ ...plan, findings: [{ ...plan.findings[0], unit: "x".repeat(33) }] }).success).toBe(false);
  });
});
