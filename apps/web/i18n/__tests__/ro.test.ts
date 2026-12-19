import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import type { MessageTree } from "../merge";
import ro from "@/messages/ro.json";
import { messagesFor } from "../catalog";
import { lookupMessage } from "../merge";
import { resolveLanguage } from "../resolve";
import { SUPPORTED_LANGUAGES } from "../config";

describe("Romanian UI", () => {
  it.each(["ro-RO", "ro-MD", "ro"])("matches %s and respects the explicit choice", (tag) => {
    expect(resolveLanguage({ acceptLanguage: tag })).toBe("ro");
    expect(resolveLanguage({ acceptLanguage: tag, cookie: "uk" })).toBe("uk");
  });

  it("uses the Romanian catalog without a missing English key", () => {
    const missing: string[] = [];
    const messages = messagesFor("ro", (key) => missing.push(key));
    expect(missing).toEqual([]);
    expect(lookupMessage(messages, "auth.signIn.submit")).toBe("Autentificare");
    for (const language of SUPPORTED_LANGUAGES) {
      const catalog = messagesFor(language);
      expect(lookupMessage(catalog, "common.language.uk")).toBe("Українська");
      expect(lookupMessage(catalog, "common.language.ro")).toBe("Română");
    }
  });

  it("preserves product names and clinical abbreviations", () => {
    function verify(source: MessageTree, prefix = "") {
      for (const [key, value] of Object.entries(source)) {
        const path = prefix + key;
        if (typeof value !== "string") {
          verify(value, path + ".");
          continue;
        }
        for (const token of value.match(/\b(?:OpenVPM|Stripe|SOAP|CSV|PDF|SMS)\b/g) ?? []) {
          expect(lookupMessage(ro, path), path).toContain(token);
        }
      }
    }
    verify(en);
  });

  it.each([[1, "1 pacient"], [2, "2 pacienți"], [20, "20 de pacienți"]] as const)(
    "formats %i patients", (count, expected) => {
      expect(new IntlMessageFormat(ro.patients.totalCount, "ro").format({ count })).toBe(expected);
    },
  );
});
