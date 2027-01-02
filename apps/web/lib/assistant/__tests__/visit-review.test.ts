import { expect, it } from "vitest";
import { conflictingValues, differentPatient, sourceReview } from "../visit-review";

it("keeps all source lines and flags possible omissions, including changed numbers", () => {
  const source = "Кашель. Вага 4,7 кг. Глюкоза 5.2. УЗД. Контроль. Краплі.";
  expect(sourceReview(source, "Кашель. Вага 4.7 кг. Глюкоза 52.").map(r => r.missing))
    .toEqual([false, false, true, true, true, true]);
  expect(sourceReview(source, source).filter(r => r.missing)).toEqual([]);
  expect(sourceReview("", "Weight 4.7 kg")).toEqual([]);
});
it("flags an absent procedure even when another finding is present", () => {
  expect(sourceReview("Swab taken. Ultrasound performed. Recheck.", "Swab taken.")[1]?.missing).toBe(true);
});

it("compares measurements without converting clinical units or equating decimal shifts", () => {
  const labs = [{ testName: "Report: Glucose", resultValue: "5.2", unit: "mmol/L" }];
  expect(conflictingValues("4,7 кг", "4.7 kg. Глюкоза 5,2 ммоль/л.", "4.70", labs)).toEqual([]);
  expect(conflictingValues("0,5 мл", "5 ml", null, [])).toHaveLength(1);
  expect(conflictingValues("0,5 мл", "0.5 mg", null, [])).toHaveLength(1);
  expect(conflictingValues("", "Weight 4 kg. Glucose 52 mg/dL", "4.7", labs)).toHaveLength(2);
  expect(differentPatient(" ЛУНА ", "Луна")).toBe(false);
  expect(differentPatient("Марс", "Луна")).toBe(true);
});
