import { PATIENT_SEX_OPTIONS } from "@/lib/patients/sex";
import { isRabiesVaccineName } from "@/lib/records/vaccination-policy";
import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import { messagesFor } from "../catalog";
import { SUPPORTED_LANGUAGES, type Language } from "../config";
import { lookupMessage } from "../merge";

function format(locale: Language, path: string, values: Record<string, number | string>) {
  const pattern = lookupMessage(messagesFor(locale), path);
  if (!pattern) throw new Error(path);
  return new IntlMessageFormat(pattern, locale).format(values);
}

describe("localized counts", () => {
  it.each([
    ["en", 2, "2 days left in trial"],
    ["uk", 0, "0 днів"],
    ["uk", 1, "1 день"],
    ["uk", 2, "2 дні"],
    ["uk", 5, "5 днів"],
    ["uk", 11, "11 днів"],
    ["uk", 21, "21 день"],
    ["uk", 22, "22 дні"],
    ["ro", 1, "1 zi"],
    ["ro", 2, "2 zile"],
    ["ro", 20, "20 de zile"],
    ["es-419", 1, "1 día"],
    ["es-419", 2, "2 días"],
    ["it", 1, "1 giorno"],
    ["it", 2, "2 giorni"],
  ] as const)("formats %s trial length %i", (locale, count, expected) => {
    for (const scope of ["layoutTrialBadge", "settings"]) {
      expect(format(locale, scope + ".trialDaysLeft", { count })).toContain(expected);
    }
  });

  it("handles skipped conflicts independently from the number of created appointments", () => {
    expect(format("en", "schedule.recurringCreated", { created: 1, skipped: 0 }))
      .toBe("Created 1 recurring appointment");
    expect(format("en", "schedule.recurringCreated", { created: 2, skipped: 1 }))
      .toBe("Created 2 recurring appointments; skipped 1 conflict");
    expect(format("uk", "schedule.seriesEnded", { count: 22 }))
      .toBe("Скасовано 22 майбутні записи в серії");
  });

  it.each([
    [1, "рахунок"],
    [2, "рахунки"],
    [11, "рахунків"],
    [21, "рахунок"],
  ])("localizes %i generated wellness invoices", (count, noun) => {
    expect(format("uk", "billing.wellnessGenerated", { count }))
      .toBe(`За програмами профілактики створено ${count} ${noun}`);
  });

  it("uses independent plural forms for days and working windows", () => {
    expect(format("uk", "settingsProviderHours.scheduleSummary", { days: 2, windows: 5 }))
      .toBe("2 дні · 5 робочих інтервалів");
  });

  it.each(SUPPORTED_LANGUAGES)("preserves lab evidence in %s with and without a range", (locale) => {
    const values = { value: "12.5 unit", flag: String(format(locale, "labResults.abnormal", {})) };
    const snapshot = format(locale, "labResults.snapshot", values);
    const withRange = format(locale, "labResults.snapshotRange", { ...values, low: "0", high: "9.50" });
    for (const text of [snapshot, withRange]) {
      expect(text).toContain(values.value);
      expect(text).toContain(values.flag);
    }
    expect(withRange).toContain("0–9.50");
    expect(snapshot).not.toContain("0–9.50");
    if (locale === "en") expect(snapshot).toContain("Snapshot:");
  });

  it.each(SUPPORTED_LANGUAGES)("preserves clinical labels and financial values in %s", (locale) => {
    const labels = PATIENT_SEX_OPTIONS.map((key) => format(locale, "patientSex." + key, {}));
    expect(new Set(labels).size).toBe(4);
    expect(isRabiesVaccineName(String(format(locale, "recordsVaccinationFormFields.eGRabies", {})))).toBe(true);
    expect(format(locale, "recordsVaccinationFormFields.eGDefensor3", {})).toContain("Defensor 3");
    expect(format(locale, "billingNew.tax", { rate: "7.25" })).toContain("7.25%");
    for (const unit of ["°F", "°C"]) {
      expect(format(locale, "patientsId.temp", { unit })).toContain(unit);
    }
    const pounds = format(locale, "patientsId.lb", {});
    expect(pounds).toBe(locale === "uk" ? "фунт" : "lb");
    for (const key of ["patientsId.weight", "recordsWeightCorrectionDialog.correctedWeight"]) {
      expect(format(locale, key, { unit: String(pounds) })).toContain("(" + pounds + ")");
    }
    for (const [key, statuses] of [
      ["records.rxStatus", ["active", "completed", "cancelled", "expired"]],
      ["records.problemStatus", ["active", "chronic", "resolved"]],
      ["labResults.resultStatus", ["pending", "completed", "reviewed"]],
    ] as const) {
      expect(new Set(statuses.map((status) => format(locale, key, { status }))).size).toBe(statuses.length);
      expect(format(locale, key, { status: "new_status" })).toBe("new_status");
    }
    const scope = "recordsPrescriptionLifecycleControl.";
    const charges = ["pending", "invoiced", "waived"].map((status) =>
      format(locale, scope + "charge", { status }),
    );
    expect(new Set(charges).size).toBe(3);
    expect(format(locale, scope + "charge", { status: "new_status" })).toBe("new_status");
    expect(format(locale, scope + "createdWithStock", { quantity: 17 })).toContain("17");
  });

  it.each(SUPPORTED_LANGUAGES)("keeps %s catalog and dynamic values intact", (locale) => {
    for (const key of ["lowStockAlerts", "expiredProducts", "expiringSoon"]) {
      expect(format(locale, "reports." + key, { count: 17 })).toContain("17");
    }
    for (const key of ["hoursMinutesAgo", "inHoursMinutes"]) {
      expect(format(locale, "whiteboard." + key, { hours: 2, minutes: 45 })).toMatch(/2.*45/);
    }
    const catalog = messagesFor(locale);
    expect(messagesFor(locale)).toBe(catalog);
    expect(format(locale, "encountersAppointmentId.invoiceStatus", { status: "new_status" }))
      .toBe("new_status");
    expect(format(locale, "billing.scheduledInvoicesDue", { count: 2, subtotal: "123 MDL" }))
      .toContain("123 MDL");
    expect(format(locale, "buildScenes.bookingSetup", { logo: "yes", count: 2, path: "/book/test" }))
      .toContain("/book/test");
    expect(format(locale, "layoutPreviewAllotments.resourceRemaining", {
      resource: "email", remaining: 7, limit: 25,
    })).toMatch(/7.*25/);
  });
});
