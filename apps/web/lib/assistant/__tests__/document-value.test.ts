import { expect, it } from "vitest";
import { numericText } from "../clinical-context";
import { conflictingValues } from "../visit-review";

it("normalizes decimal notation without choosing between competing values", () => {
  expect(numericText("٥٫٢, ۵۲, ５２")).toBe("5.2, 52, 52");
  expect(numericText("5,2, а не 52")).toBe("5.2, а не 52");
  expect(numericText("5.2 or 52")).toBe("5.2 or 52");
});
it("compares named laboratory results without a specific analyte dictionary", () => {
  const lab = { testName: "Report: Lactate", resultValue: "2", unit: "mmol/L" };
  expect(conflictingValues("", "Lactate ٣ mmol/L", null, [lab])).toHaveLength(1);
  expect(conflictingValues("", "Lactate ٢ mmol/L", null, [lab])).toEqual([]);
});
