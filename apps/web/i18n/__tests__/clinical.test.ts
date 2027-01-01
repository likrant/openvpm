import React, { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SoapNoteDisplay } from "@/components/SoapNoteDisplay";
import { ConsentNotice } from "@/components/scribe/recorder-parts";
import {
  initialVaccinationForm,
  VaccinationFormFields,
} from "@/components/records/vaccination-form-fields";
import en from "@/messages/en.json";
import uk from "@/messages/uk.json";

function render(locale: "uk" | "en", children: ReactNode) {
  return renderToStaticMarkup(createElement(NextIntlClientProvider, {
    locale, messages: locale === "uk" ? uk : en, timeZone: "UTC", children,
  }));
}

describe("Ukrainian clinical screens", () => {
  beforeEach(() => { vi.stubGlobal("React", React); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows clear Ukrainian recording consent and a translated action", () => {
    const html = render("uk", createElement(ConsentNotice, { onAgree: vi.fn(), onCancel: vi.fn() }));
    expect(html).toContain("всі присутні знають про запис");
    expect(html).toContain("Усі згодні — почати запис");
    expect(html).not.toContain("Everyone agrees");
  });

  it("only changes headings in a stored SOAP note", () => {
    const text = "Synthetic note: keep the original spelling, {name}, and 1.50.";
    const note = createElement(SoapNoteDisplay, { subjective: text });
    expect(render("en", note)).toContain("Subjective");
    const html = render("uk", note);
    expect(html).toContain("Скарги й анамнез");
    expect(html).toContain(text);
  });

  it("preserves vaccination inputs, option codes and user-supplied values", () => {
    const form = {
      ...initialVaccinationForm(),
      vaccineName: "Rabies",
      lotNumber: "TEST-001",
    };
    const fields = createElement(VaccinationFormFields, { form, setForm: vi.fn() });
    const english = render("en", fields);
    const ukrainian = render("uk", fields);
    const controls = (html: string) => html.match(/(?:name|value)="[^"]*"/g);
    expect(controls(ukrainian)).toEqual(controls(english));
    expect(ukrainian).toContain('value="TEST-001"');
    expect(ukrainian).toContain('value="booster"');
    expect(ukrainian).toContain("Бустерна доза");
    expect(ukrainian).toContain("Номер жетона про щеплення проти сказу");
  });

  it.each([
    [1, "1 пацієнт", "1 прийом"],
    [2, "2 пацієнти", "2 прийоми"],
    [11, "11 пацієнтів", "11 прийомів"],
    [21, "21 пацієнт", "21 прийом"],
  ] as const)("formats staff counts for %i", (count, patients, visits) => {
    const t = createTranslator({ locale: "uk", messages: uk });
    expect(t("patients.totalCount", { count })).toBe(patients);
    expect(t("schedule.appointmentCount", { count })).toBe(visits);
  });
});
