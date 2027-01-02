import { SCRIBE_LANGUAGE_NAMES, type ScribeLanguage } from "@/lib/scribe/language";
import { soapDraftSchema } from "@/lib/ai/soap-draft";
import { sourcedExample, sourcedNote } from "@/lib/scribe/source-review";
import { sourceRules } from "./clinical-safety";

export const noteFormat = `- Return ONLY a JSON object with note and evidence. The note has the string keys ${Object.keys(soapDraftSchema.shape).join(", ")}. Each value is one string of plain text (use line breaks for separate findings or steps), never a nested object or list. No markdown fences, no commentary.`;

export const noteEvidence = `- ${sourceRules}
- Leave unsupported sections empty. Never pad with "Temperature: [add]" or other template prompts. Use assessment only for a clinician's explicit assessment.
- Cite both the question and its answer for short replies. Include the explicit recap when it clarifies a negative answer. Preserve negation in every relevant sentence. Do not mix a withheld treatment with an unrelated finding in the same sentence.
- For each populated section include evidence entries with its English section key and the 1-based transcript sentence number in quote. Use one entry per supporting sentence. Never cite chart details. If a number is explicitly corrected, use only the replacement in the note and cite its sentence.`;

export const drugSpelling = `- Copy drug names, doses, and measurements exactly as spoken. If one is unclear, write "[confirm]" beside it.`;

export const noteLanguage = (language: ScribeLanguage = "en") =>
  `Write all note values in ${SCRIBE_LANGUAGE_NAMES[language]}, regardless of the transcript language. Translate every clinical sentence, including quoted observations and negative findings, into ${SCRIBE_LANGUAGE_NAMES[language]}. Never copy sentences in another language. Preserve patient names, drug names, numbers and units as spoken. Keep the section keys in English.\n`;
export const evidenceExample =
  `\nReturn note and evidence. The note contains ${Object.keys(soapDraftSchema.shape).join(", ")}.` +
  `\nExample format only (never copy these clinical details):\n${JSON.stringify(sourcedNote.parse(sourcedExample))}\n`;
