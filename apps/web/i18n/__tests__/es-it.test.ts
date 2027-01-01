import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import { messagesFor } from "../catalog";
import { lookupMessage, type MessageTree } from "../merge";

const locales = [
  ["es-419", "Pacientes", "1 paciente", "2 pacientes"],
  ["it", "Pazienti", "1 paziente", "2 pazienti"],
] as const;

describe.each(locales)("%s practice interface", (language, patients, one, two) => {
  const missing: string[] = [];
  const catalog = messagesFor(language, (key) => missing.push(key));

  it("covers every English key and formats patient counts", () => {
    expect(missing).toEqual([]);
    expect(lookupMessage(catalog, "sidebar.labels.patients")).toBe(patients);
    const count = new IntlMessageFormat(lookupMessage(catalog, "patients.totalCount")!, language);
    expect(count.format({ count: 1 })).toBe(one);
    expect(count.format({ count: 2 })).toBe(two);
  });

  it("preserves clinical terms, service names and file formats", () => {
    function verify(source: MessageTree, prefix = "") {
      for (const [key, value] of Object.entries(source)) {
        const path = prefix + key;
        if (typeof value !== "string") {
          verify(value, path + ".");
          continue;
        }
        for (const token of value.match(/\b(?:OpenVPM|Stripe|SOAP|CSV|PDF|SMS|API)\b/g) ?? []) {
          expect(lookupMessage(catalog, path), path).toContain(token);
        }
      }
    }
    verify(en);
  });
});
