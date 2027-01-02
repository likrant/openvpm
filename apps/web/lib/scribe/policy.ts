import type { SoapDraft } from "@/lib/ai/soap-draft";
import type { ScribeLanguage } from "./language";

/**
 * Limits and formatting shared by the Scribe page and its server route. Kept
 * free of server-only imports so the page can use it.
 */

export const SCRIBE_CORRECTION_MAX_LENGTH = 4_000;

/** Room for a full 45-minute recording of fast conversation. */
export const SCRIBE_TRANSCRIPT_MAX_LENGTH = 60_000;
/** How much of the transcript so far is sent along with the next segment. */
export const SCRIBE_PREVIOUS_TAIL_LENGTH = 400;
export const SCRIBE_PATIENT_NAME_MAX_LENGTH = 120;
export const SCRIBE_SPECIES_MAX_LENGTH = 60;

export const SCRIBE_SECTIONS = [
  { key: "subjective", label: "Subjective" },
  { key: "objective", label: "Objective" },
  { key: "assessment", label: "Assessment" },
  { key: "plan", label: "Plan" },
] as const satisfies ReadonlyArray<{ key: keyof SoapDraft; label: string }>;

const SECTION_LABELS: Record<ScribeLanguage, readonly [string, string, string, string]> = {
  en: ["Subjective", "Objective", "Assessment", "Plan"],
  uk: ["Скарги й анамнез", "Об’єктивні дані", "Оцінка стану", "План"],
  ro: ["Date subiective", "Date obiective", "Evaluare clinică", "Plan"],
  it: ["Dati soggettivi", "Dati oggettivi", "Valutazione clinica", "Piano clinico"],
  "es-419": ["Datos subjetivos", "Datos objetivos", "Evaluación clínica", "Plan"],
};

export function scribeSections(language: ScribeLanguage = "en") {
  return SCRIBE_SECTIONS.map((section, index) => ({
    key: section.key,
    label: SECTION_LABELS[language][index]!,
  }));
}

/** Plain-text note for pasting into another record system. */
export function formatScribeNote(draft: SoapDraft, language: ScribeLanguage = "en"): string {
  return scribeSections(language).filter(({ key }) => draft[key].trim().length > 0)
    .map(({ key, label }) => `${label}\n${draft[key].trim()}`)
    .join("\n\n");
}
