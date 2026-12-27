import { SCRIBE_LANGUAGE_NAMES, type ScribeLanguage } from "@/lib/scribe/language";

export function transcriptionHint(language?: ScribeLanguage) {
  let prompt = "";
  if (language) {
    prompt +=
      "The clinician's interface language is " +
      SCRIBE_LANGUAGE_NAMES[language] +
      ". Use this as a speech recognition hint only. Preserve the spoken language and every self-correction. If unclear write [unclear], never guess numbers or names.\n";
    if (language === "uk")
      prompt += "Expect Ukrainian in Cyrillic, not Polish or Slovak. Do not transliterate.\n";
  }
  return prompt;
}
