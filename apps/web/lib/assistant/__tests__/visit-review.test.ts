import { expect, it } from "vitest";
import { sourceReview } from "../visit-review";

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
