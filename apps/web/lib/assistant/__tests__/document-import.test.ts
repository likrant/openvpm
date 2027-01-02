import { labAppointmentId } from "../document-import";
import { describe, expect, it } from "vitest";
import { ASSISTANT_FILE_MAX } from "../proposal";
import { hasDocumentValues, documentChartText, documentImportPlanSchema } from "../document-import";
const plan = { patientId: "eb395cf2-ce73-4598-8eb2-17a0e4319236", destination: "lab_results", language: "en", title: "Synthetic", sourceDate: "03.04.2022", findings: [{ label: "pH", value: "6.5?", unit: "", reference: "5–7", page: 1 }], uncertainty: "Verify writing" };
describe("document import plan", () => {
  it("keeps the document visit but only links clinic tests to visit work", () => {
    const appointmentId = "e9223ae8-6e8f-4226-9173-59ef26d52554";
    const source = { ...plan, appointmentId };
    for (const labOrigin of [undefined, "external", "clinic"]) {
      const parsed = documentImportPlanSchema.parse({ ...source, labOrigin });
      expect(parsed.appointmentId).toBe(appointmentId);
      expect(labAppointmentId(parsed)).toBe(labOrigin === "clinic" ? appointmentId : undefined);
    }
    expect(documentImportPlanSchema.safeParse({ ...plan, labOrigin: "clinic" }).success).toBe(false);
  });
  it("compares only documents with actual values", () => {
    const parsed = documentImportPlanSchema.parse(plan);
    expect(hasDocumentValues(parsed)).toBe(true);
    expect(hasDocumentValues({ ...parsed, findings: [] })).toBe(false);
    expect(hasDocumentValues({ ...parsed, findings: [{ ...parsed.findings[0], value: "  " }] })).toBe(false);
    expect(hasDocumentValues({ ...parsed, findings: [{ ...parsed.findings[0], value: "0" }] })).toBe(true);
  });
  it("keeps the approved summary alongside the original values and reference intervals", () => {
    const reviewed = documentImportPlanSchema.parse({ ...plan, summary: "Reviewed report" });
    expect(documentChartText(reviewed)).toContain("Reviewed report");
    expect(documentChartText(reviewed)).toContain("5–7");
    expect(documentImportPlanSchema.safeParse({ ...plan, summary: "x".repeat(601) }).success).toBe(false);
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
