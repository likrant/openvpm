import { expect, it } from "vitest";
import { reviewNote, checkSource } from "../source-review";

const note = { subjective: "", objective: "4.7 kg", assessment: "", plan: "" };
const quote = "4.2, sorry, 4.7 kg";
const evidence = [{ section: "objective", quote }];
it("checks actual transcript spans and rejects unsupported sections", () => {
  expect(reviewNote({ note, evidence }, quote)).toEqual(note);
  expect(() => reviewNote({ note, evidence }, "Something else")).toThrow();
  expect(() => reviewNote({ note: { ...note, assessment: "infection" }, evidence }, quote)).toThrow();
});
it.each([
  ["Отит", "Мазок узяли, відповіді ще нема."],
  ["IV catheter", "Catheter placed"],
  ["Test-E orally", "Test-E"],
  ["Цитологія", "Мазок"],
  ["Nasal flush", "Flush planned"],
])("blocks unsupported %s in a draft", (claim, source) => {
  expect(() => checkSource(claim, source)).toThrow();
  expect(() => checkSource(claim, claim)).not.toThrow();
});

it.each(["якщо вільно", "if it’s free"])("retains a dropped condition: %s", (condition) => {
  const transcript = "9:00, " + condition;
  const result = reviewNote(
    {
      note: { ...note, objective: "", plan: "9:00" },
      evidence: [{ section: "plan", quote: "9:00" }],
    },
    transcript,
  );
  expect(result.plan).toContain("[confirm] “" + condition + "”");
});

it("rejects superseded values across a transcript boundary", () => {
  const quote = "4.2 kg,\nsorry, 4.7 kg";
  const evidence = [{ section: "objective", quote }];
  expect(() => reviewNote({ note: { ...note, objective: "4,2 кг" }, evidence }, quote)).toThrow();
  expect(reviewNote({ note, evidence }, quote)).toEqual(note);
});
it.each([
  ["Start drops tomorrow", "Holding off on drops."],
  ["Призначимо краплі", "Краплі поки не призначаю."],
  ["Booked tomorrow", "Tomorrow if free"],
])("rejects a fabricated action: %s", (plan, quote) => {
  expect(() =>
    reviewNote(
      {
        note: { ...note, objective: "", plan },
        evidence: [{ section: "plan", quote }],
      },
      quote,
    ),
  ).toThrow();
});

it("marks ambiguous weights even when the draft discarded the second reading", () => {
  const quote = "Вага 44,30 кг.\nВага дорослого 47 кг.";
  const result = reviewNote(
    {
      note: { ...note, objective: "44,30 кг" },
      evidence: [{ section: "objective", quote }],
    },
    quote,
  );
  expect(result.objective).toContain("[confirm] 44,30 кг / 47 кг");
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

it("recognizes withheld therapy and rejects reversing the decision", () => {
  expect(() => checkSource("Drops withheld.", "Holding off on drops.")).not.toThrow();
  expect(() => checkSource("Give drops.", "Drops withheld.")).toThrow();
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
  ["Give Example-A", "Example-A cancelled."],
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
  ["Give Example-B", "Example-A cancelled and Example-B cancelled."],
])("rejects a changed measurement or repeated cancellation: %s", (claim, source) => {
  expect(() => checkSource(claim, source)).toThrow();
});
it("checks explicit corrections for a non-weight measurement", () => {
  const text = "2 ml, correction, 3 ml";
  expect(() =>
    reviewNote(
      {
        note: { ...note, objective: "2 ml" },
        evidence: [{ section: "objective", quote: text }],
      },
      text,
    ),
  ).toThrow();
  expect(() => checkSource("2.5 mg/kg", "2,5 мг/кг")).not.toThrow();
});

it("binds a negative reply to its question without reversing the answer", () => {
  const transcript = "Were drops given? No.";
  const draft = (subjective: string) =>
    reviewNote(
      {
        note: { ...note, objective: "", subjective },
        evidence: [{ section: "subjective", quote: 2 }],
      },
      transcript,
    );
  expect(draft("No drops given.").subjective).toBe("No drops given.");
  expect(() => draft("Drops given.")).toThrow();
  expect(() =>
    checkSource("Scratching on the right. No drops given.", "Scratching on the right, no drops given."),
  ).not.toThrow();
});
it("recognizes the full kilogram unit without allowing a change of weight", () => {
  expect(() => checkSource("5.2 kg", "5.2 kilograms")).not.toThrow();
  expect(() => checkSource("5.3 kilograms", "5.2 kg")).toThrow();
});

it("distinguishes a question's subject from incidental details", () => {
  const source = "Has anyone put drops in the ear at home? No. Scratching started on the way home.";
  expect(() => checkSource("Scratching started on the way home. No drops given.", source)).not.toThrow();
  expect(() => checkSource("Drops were given.", source)).toThrow();
  expect(() => checkSource("Vomiting reported.", "Any vomiting since Tuesday? No.")).toThrow();
});

it("keeps an affirmative clause after a negative answer", () => {
  expect(() => checkSource("She still plays.", "No, she still plays.")).not.toThrow();
});
