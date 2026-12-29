import { expect, it } from "vitest";
import { flagCompetingMeasurements, reviewNote, checkSource } from "../source-review";

const note = { subjective: "", objective: "4.7 kg", assessment: "", plan: "" };
const quote = "4.2, sorry, 4.7 kg";
const evidence = [{ section: "objective", quote }];
it("checks actual transcript spans and rejects unsupported sections", () => {
  expect(reviewNote({ note, evidence }, quote)).toEqual(note);
  expect(() => reviewNote({ note, evidence }, "Something else")).toThrow();
  expect(() => reviewNote({ note: { ...note, assessment: "infection" }, evidence }, quote)).toThrow();
});
it("resolves Ukrainian evidence from the original sentences and rejects absent indices", () => {
  const transcript = "Вага 4,2 кг.\nПерепрошую, 4,7 кг. Краплі поки не призначаю.";
  const result = {
    note: { ...note, objective: "Вага 4,7 кг.", plan: "Краплі не призначені." },
    evidence: [
      { section: "objective", quote: 2 },
      { section: "plan", quote: 3 },
    ],
  };
  expect(reviewNote(result, transcript)).toEqual(result.note);
  expect(() => reviewNote(result, "Вага 4,2 кг.")).toThrow();
});

it("checks both index and wording of a copied transcript line", () => {
  const transcript = "Weight checked. 4.7 kg";
  const run = (quote: string) =>
    reviewNote({ note, evidence: [{ section: "objective", quote }] }, transcript);
  expect(run("[2] 4.7 kg")).toEqual(note);
  expect(run("[2]")).toEqual(note);
  expect(() => run("[1] 4.7 kg")).toThrow();
  expect(() => run("[2] 4.2 kg")).toThrow();
  expect(() => run("[3]")).toThrow();
});

it.each([
  ["Medication 12 mg", "Medication 2 mg"],
  ["Medication 2 ml", "Medication 2 mg"],
])("rejects unsupported quantity or reversal: %s", (text, source) => {
  expect(() => checkSource(text, source)).toThrow();
});
it("accepts equivalent decimal and unit notation", () => {
  expect(() => checkSource("Weight 4.7 kg", "Вага 4,7 кг")).not.toThrow();
});

it("does not propagate a negation through a shared time or a line break", () => {
  expect(() => checkSource("Ate today", "No vomiting today. Ate today.")).not.toThrow();
  expect(() => checkSource("Example-A given", "No vomiting\nExample-A given")).not.toThrow();
});

it.each([
  ["2 mg", "2 mg/kg"],
  ["4 ml", "4 mg"],
  ["10 mg/kg", "10 mg"],
  ["5 mmol/L", "5 mg/dL"],
  ["5 %", "6 %"],
  ["3 cm", "3 mm"],
])("rejects a changed measurement or repeated cancellation: %s", (claim, source) => {
  expect(() => checkSource(claim, source)).toThrow();
});
it("recognizes the full kilogram unit without allowing a change of weight", () => {
  expect(() => checkSource("5.2 kg", "5.2 kilograms")).not.toThrow();
  expect(() => checkSource("5.3 kilograms", "5.2 kg")).toThrow();
});

it.each([
  ["Вага 44,30 кг. Вага дорослого 47 кг.", "44,30 кг"],
  ["2 ml, correction, 3 ml", "3 ml"],
  ["٢ مل 2 mg. ٣ mg", "3 mg"],
  ["4.2 kg, sorry, 4.7 kg", "4.7 kg"],
])("marks competing measurements from %s before confirmation", (source, objective) => {
  const draft = flagCompetingMeasurements({ ...note, objective }, source);
  expect(draft.objective).toContain("[confirm]");
});
it("keeps equivalent repeated measurements unflagged", () => {
  expect(flagCompetingMeasurements(note, "4.70 kg. ٤٫٧ кг")).toEqual(note);
});
it("blocks unresolved measurement markers at the command boundary", async () => {
  const { soapCommand } = await import("../../assistant/clinical");
  const request = {
    ...note,
    patientId: crypto.randomUUID(),
    appointmentId: crypto.randomUUID(),
    expectedRevision: 0,
    kind: "soap.prepare",
  };
  expect(soapCommand.safeParse(request).success).toBe(true);
  expect(soapCommand.safeParse({ ...request, objective: "[confirm] 4 kg / 5 kg" }).success).toBe(false);
});
