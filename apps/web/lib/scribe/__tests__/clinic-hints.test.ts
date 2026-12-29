import { expect, it } from "vitest";
import { clinicHints, buildScribeVocabulary } from "../vocabulary";
it("limits clinic spelling hints and excludes doses, phrases and other clinics", () => {
  const hints = JSON.stringify({ a: ["ЗАК", "ЗАК", "УЗД", "TestDrug", "5mg", "give tablets", "назначить препарат", "A\nB"], b: ["Other"] });
  expect(buildScribeVocabulary(clinicHints("a", hints))).toEqual(["ЗАК", "УЗД", "TestDrug"]);
  expect(clinicHints("c", hints)).toEqual([]);
  expect(clinicHints("b", "invalid")).toEqual([]);
});
