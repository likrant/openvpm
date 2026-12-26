import { expect, it } from "vitest";
import { reviewActions, actionTarget, clinicalExample, clinicalActionSchema, recordCommand } from "../clinical-actions";
import { voiceCommandSchema } from "../voice-command";

it("routes planned work only to scheduling and completed work to review", () => {
  const planned = clinicalActionSchema.parse(clinicalExample);
  expect(actionTarget(planned)).toBe("schedule");
  expect(recordCommand(planned)).toBeNull();
  const performed = { ...planned, status: "performed" as const };
  expect(actionTarget(reviewActions([performed], planned.quote)[0]!)).toBeNull();
  const quote = "We performed an ultrasound";
  const completed = reviewActions([{ ...performed, quote }], quote)[0]!;
  expect(voiceCommandSchema.parse(recordCommand(completed)).record?.type).toBe("procedure");
});
it("suppresses cancelled medicines and never fills a fabricated dosage", () => {
  const rx = { ...clinicalExample, kind: "prescription" as const, name: "Test-D", quote: "Test-D once daily" };
  const cancel = { ...rx, status: "cancelled" as const, quote: "Cancel Test-D" };
  const cards = reviewActions([rx, cancel], rx.quote + ". " + cancel.quote);
  expect(cards.map(recordCommand)).toEqual([null, null]);
  const unsupported = reviewActions([{ ...rx, dosage: "10 mg" }], rx.quote)[0]!;
  expect(unsupported.dosage).toBeNull();
  expect(recordCommand(unsupported)).toBeNull();
  expect(recordCommand(rx)?.record?.dosage).toBeNull();
});
it("keeps ambiguous or cancelled Ukrainian actions out of the chart", () => {
  const quote = "Тест-Д скасовано";
  const card = { ...clinicalExample, name: "Тест-Д", quote, kind: "prescription" as const };
  expect(actionTarget(reviewActions([card], quote)[0]!)).toBeNull();
  expect(actionTarget(reviewActions([clinicalExample], quote)[0]!)).toBeNull();
});
