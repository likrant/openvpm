import { describe, expect, it } from "vitest";
import { CONSENT_FORM_LIBRARY } from "../consult/consent-form-library";
import { stockConsentTemplateSlug } from "../consult/consent-form-localization";
import { hasUnresolvedConsentPlaceholders } from "../consult/consent-template";
import en from "../../messages/en.json";
import uk from "../../messages/uk.json";
import ro from "../../messages/ro.json";
import es from "../../messages/es-419.json";
import italian from "../../messages/it.json";

describe("consent template localization", () => {
  it("only identifies unchanged built-in forms", () => {
    const form = CONSENT_FORM_LIBRARY[0]!;
    expect(stockConsentTemplateSlug(form)).toBe("treatment");
    expect(stockConsentTemplateSlug({ ...form, title: "Practice title" })).toBeNull();
    expect(stockConsentTemplateSlug({ ...form, body: "Practice text" })).toBeNull();
    expect(stockConsentTemplateSlug({ ...form, slug: "custom" })).toBeNull();
  });

  it("covers every template and retains unresolved staff fields in each language", () => {
    for (const form of CONSENT_FORM_LIBRARY) {
      const slug = stockConsentTemplateSlug(form)!;
      expect(slug).toBeTruthy();
      for (const catalog of [en, uk, ro, es, italian]) {
        const copy = catalog.consentTemplates[slug];
        expect(copy.title.length).toBeGreaterThan(0);
        expect(copy.body.length).toBeGreaterThan(0);
        if (hasUnresolvedConsentPlaceholders(form.body)) {
          expect(hasUnresolvedConsentPlaceholders(copy.body)).toBe(true);
        }
      }
    }
  });
});
