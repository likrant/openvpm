// Display only language names supplied by Intl. Never put free-form UI text into prompts.
const names = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
export function speechLanguageName(code: string) {
  return /^[a-z]{2}$/.test(code) ? names.of(code) : undefined;
}
export function languageChoices(locale: string) {
  const localized = new Intl.DisplayNames(locale, { type: "language" });
  const choices = [];
  for (let i = 0; i < 26 * 26; i++) {
    const code = String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
    if (speechLanguageName(code)) choices.push({ code, label: localized.of(code) ?? code });
  }
  const compare = new Intl.Collator(locale);
  return choices.sort((a, b) => compare.compare(a.label, b.label));
}
