import { expect, it } from "vitest";
import { reviewNote } from "../source-review";

const note = {
  subjective: "",
  objective: "体重 4.7 kg",
  assessment: "",
  plan: "",
};
const evidence = [{ section: "objective", quote: 1 }];
it("binds translated sections without interpreting the transcript", () => {
  expect(
    reviewNote({ note, evidence }, "الوزن أربعة فاصلة سبعة كيلوغرامات").note,
  ).toEqual(note);
});
it("requires a real source line for every populated section", () => {
  for (const quote of [0, 2, "1", "verbatim"]) {
    expect(() =>
      reviewNote({ note, evidence: [{ section: "objective", quote }] }, "A"),
    ).toThrow();
  }
  expect(() =>
    reviewNote({ note: { ...note, plan: "x" }, evidence }, "A"),
  ).toThrow();
  expect(() => reviewNote({ note, evidence: [] }, "A")).toThrow();
});
