import { expect, it } from "vitest";
import { visitGuide, wantsVisitReview } from "../visit-guide";

it("requires a fresh non-truncated list before offering scheduling", () => {
  expect(visitGuide(undefined, null, false).maySchedule).toBe(false);
  expect(visitGuide([], null, true).maySchedule).toBe(false);
  expect(visitGuide([], null, false).maySchedule).toBe(true);
  expect(visitGuide(Array(20).fill({ status: "checked_out" as const, id: "x" }), null, false).maySchedule).toBe(false);
});
it("never guesses an encounter or restores another patient’s selection", () => {
  const rows = [{ id: "a", status: "in_exam" as const }, { id: "b", status: "checked_in" as const }, { id: "c", status: "checked_out" as const }];
  expect(visitGuide(rows, "other", false)).toMatchObject({ needsChoice: true, selected: undefined, maySchedule: false });
  expect(visitGuide(rows, "b", false)).toMatchObject({ selected: rows[1], previous: rows[2] });
});
it.each(["Знайди Луну і покажи попередній огляд", "Find Luna and open her visit"])("keeps the selection visible for %s", text => {
  expect(wantsVisitReview(text)).toBe(true);
});
