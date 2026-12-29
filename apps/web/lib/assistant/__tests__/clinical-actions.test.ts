import { expect, it } from "vitest";
import {
  reviewActions,
  actionTarget,
  clinicalExample,
  clinicalActionSchema,
  recordCommand,
} from "../clinical-actions";
import { voiceCommandSchema } from "../voice-command";

it("routes planned work only to scheduling and completed work to review", () => {
  const planned = clinicalActionSchema.parse(clinicalExample);
  expect(actionTarget(planned)).toBe("schedule");
  expect(recordCommand(planned)).toBeNull();
  const performed = { ...planned, status: "performed" as const };
  expect(actionTarget(reviewActions([performed], planned.quote)[0]!)).toBeNull();
  const quote = "We performed an ultrasound";
  const completed = reviewActions([{ ...performed, quote }], quote, [true])[0]!;
  expect(voiceCommandSchema.parse(recordCommand(completed)).record?.type).toBe("procedure");
});
it("suppresses cancelled medicines and never fills a fabricated dosage", () => {
  const rx = {
    ...clinicalExample,
    kind: "prescription" as const,
    name: "Test-D",
    quote: "Test-D once daily",
  };
  const cancel = { ...rx, status: "cancelled" as const, quote: "Cancel Test-D" };
  const cards = reviewActions([rx, cancel], rx.quote + ". " + cancel.quote);
  expect(cards.map(recordCommand)).toEqual([null, null]);
  const unsupported = reviewActions([{ ...rx, dosage: "10 mg" }], rx.quote, [true])[0]!;
  expect(unsupported.dosage).toBeNull();
  expect(recordCommand(unsupported)).toBeNull();
  expect(recordCommand(rx)?.record?.dosage).toBeNull();
});
it("keeps ambiguous or cancelled Ukrainian actions out of the chart", () => {
  const quote = "Тест-Д скасовано";
  const card = { ...clinicalExample, name: "Тест-Д", quote, kind: "prescription" as const };
  expect(actionTarget(reviewActions([card], quote, [false])[0]!)).toBeNull();
  expect(actionTarget(reviewActions([clinicalExample], quote)[0]!)).toBeNull();
});

it("limits cancellation to the named item in a mixed command", () => {
  const quote = "Cancel Test-D. We performed an exam. Plan an ultrasound next week.";
  const cards = reviewActions(
    [
      { ...clinicalExample, kind: "prescription", name: "Test-D", status: "cancelled", quote },
      { ...clinicalExample, name: "exam", status: "performed", quote },
      { ...clinicalExample, quote },
    ],
    quote,
    [true, true, true],
  );
  expect(cards.map(actionTarget)).toEqual([null, "procedures", "schedule"]);
});

it("keeps the availability qualifier from the original sentence", () => {
  const followUp = {
    ...clinicalExample,
    kind: "followUp" as const,
    name: "повторний прийом",
    quote: "Покажи час на повторний прийом",
  };
  const text = followUp.quote + ", якщо вільно.";
  expect(reviewActions([followUp], text)[0]?.quote).toBe(text);
});

it.each([
  "We performed an exam.",
  "Провели огляд.",
  "Check availability for a follow-up.",
  "Покажи час на повторний прийом.",
])("never synthesizes omitted tasks from %s", (text) => {
  expect(reviewActions([], text)).toEqual([]);
  expect(reviewActions([clinicalExample], text + " " + clinicalExample.quote, [true])).toHaveLength(1);
});

it.each([
  ["УЗД", "УЗД не провели."],
  ["Ultrasound", "Ultrasound was not performed."],
  ["УЗИ", "УЗИ не сделали."],
  ["ultrasound", "We never performed an ultrasound."],
  ["УЗД", "Вчора провели УЗД. Сьогодні не потрібно."],
  ["exam", "We performed an exam. Wrong patient."],
  ["exam", "We performed an exam. Cancel that."],
])("vetoes even clipped evidence for %s in %s", (name, text) => {
  const a = { ...clinicalExample, name, quote: name, status: "performed" as const };
  for (const quote of [name, text]) {
    const reviewed = reviewActions([{ ...a, quote }], text, [false]);
    expect(reviewed.map(actionTarget)).toEqual([null]);
    expect(reviewActions(reviewed, text).map(recordCommand)).toEqual([null]);
  }
});
it.each([
  "Якщо стане гірше, дати Test-D.",
  "Give Test-D if symptoms worsen.",
  "Test-D не 5 мл, а 0,5 мл.",
  "Дать Test-D. Передумал.",
  "Give Test-D. Cancel Test-D.",
  "Give Test-D. Don’t give it.",
  "Give Test-D?",
  "Призначити Test-D. Не давати.",
])("blocks unsafe prescriptions in %s", (text) => {
  const card = { ...clinicalExample, name: "Test-D", kind: "prescription" as const, quote: "Test-D" };
  expect(reviewActions([card], text, [false]).map(actionTarget)).toEqual([null]);
});

it("rejects a partial review even when the first row is supported", () => {
  const items = [clinicalExample, clinicalExample];
  expect(reviewActions(items, clinicalExample.quote, [true]).map(actionTarget)).toEqual([null, null]);
});
it("requires a matching excerpt even after positive review", () => {
  expect(reviewActions([clinicalExample], "anderer Patient", [true]).map(actionTarget)).toEqual([null]);
});
