/** Supported output languages. This list also validates all model instructions. */
export const SCRIBE_LANGUAGES = ["en", "uk", "ro", "it", "es-419"] as const;
export type ScribeLanguage = (typeof SCRIBE_LANGUAGES)[number];

export const SCRIBE_LANGUAGE_NAMES: Record<ScribeLanguage, string> = {
  en: "English",
  uk: "Ukrainian",
  ro: "Romanian",
  it: "Italian",
  "es-419": "Latin American Spanish",
};

/** Use the actual interface language; never pass arbitrary page text to the model. */
export function scribeLanguageForTag(tag: string | null | undefined): ScribeLanguage {
  const normalized = tag?.trim().toLowerCase();
  return SCRIBE_LANGUAGES.find((language) => language === normalized) ?? "en";
}

/** The app's root html lang tracks the selected UI locale. */
export function scribeDocumentLanguage(): ScribeLanguage {
  return scribeLanguageForTag(typeof document === "undefined" ? null : document.documentElement.lang);
}
