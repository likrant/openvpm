import { expect, it } from "vitest";
import { ordinalIndex } from "../ordinal";
it("only selects a visible item of the requested type", () => {
  expect(ordinalIndex("Другий пацієнт.", "patient", 2)).toBe(1);
  expect(ordinalIndex("The first free slot", "slot", 3)).toBe(0);
  expect(ordinalIndex("Второго пациента", "patient", 2)).toBe(1);
  for (const text of ["не другого", "first or second", "second patient", "third", "0", "1.5", "first slot tomorrow"])
    expect(ordinalIndex(text, "slot", 2)).toBe(-1);
});
