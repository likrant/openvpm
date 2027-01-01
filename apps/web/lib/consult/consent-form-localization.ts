import { CONSENT_FORM_LIBRARY } from "./consent-form-library";

export const CONSENT_TEMPLATE_SLUGS = ["treatment","surgery-anesthesia","dental","euthanasia","estimate-approval","vaccine-declination","boarding","telehealth","photo-release","records-release"] as const;
export type ConsentTemplateSlug = (typeof CONSENT_TEMPLATE_SLUGS)[number];

/** Only translate untouched built-in templates. Practice edits remain verbatim. */
export function stockConsentTemplateSlug(form: {
  slug: string;
  title: string;
  body: string;
}): ConsentTemplateSlug | null {
  const slug = CONSENT_TEMPLATE_SLUGS.find((value) => value === form.slug);
  const original = CONSENT_FORM_LIBRARY.find((value) => value.slug === slug);
  return slug && original && form.title === original.title && form.body === original.body
    ? slug
    : null;
}
