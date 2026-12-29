import { numericText, sourceSentences as transcriptSpans } from "../assistant/clinical-context";
import { z } from "zod";
import { soapDraftSchema, SOAP_DRAFT_EXAMPLE, SoapDraftUnavailableError } from "@/lib/ai/soap-draft";

export { transcriptSpans };
export const sourcedNote = z
  .object({
    note: soapDraftSchema,
    evidence: z
      .array(
        z
          .object({
            section: soapDraftSchema.keyof(),
            quote: z.union([z.number().int().positive(), z.string().trim().min(1).max(2000)]),
          })
          .strict(),
      )
      .max(80),
  })
  .strict();
// Generation uses only sentence numbers. The reader also supports older responses.
export const numberedNote = sourcedNote.extend({
  evidence: sourcedNote.shape.evidence.element.extend({ quote: z.number().int().positive() }).array().max(80),
});
export const sourcedExample = {
  note: SOAP_DRAFT_EXAMPLE,
  evidence: soapDraftSchema.keyof().options.map((section) => ({ section, quote: 1 })),
} satisfies z.infer<typeof sourcedNote>;

const normalize = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[’ʼ]/g, "'")
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/\s+/g, " ")
    .trim();
// Canonicalize spelling only. Never infer units or convert clinical values.
const units = new Map([
  ["ммоль", "mmol"],
  ["мкг", "mcg"],
  ["µg", "mcg"],
  ["μg", "mcg"],
  ["мл", "ml"],
  ["кг", "kg"],
  ["kilograms", "kg"],
  ["kilogram", "kg"],
  ["мг", "mg"],
  ["г", "g"],
  ["л", "l"],
  ["дл", "dl"],
  ["см", "cm"],
  ["мм", "mm"],
]);
function measurements(value: string) {
  const pattern =
    /(?<![\p{L}\d.,])([+-]?\d+(?:\.\d+)?)\s*(mmol|ммоль|mcg|мкг|[µμ]g|kilograms?|[km]g|[км]г|[md]l|[мд]л|[cm]m|[см]м|[glгл]|%|°[cfс])(?:\s*\/\s*(kg|кг|[mdмд]?[lл]))?(?![\p{L}/])/gu;

  return Array.from(numericText(value).toLowerCase().matchAll(pattern), ([raw, amount, unit, per]) => ({
    raw,
    value: Number(amount),
    unit: [units.get(unit!) ?? unit, per && (units.get(per) ?? per)].join(":"),
  }));
}

// Language-independent checks complement the mandatory full-source semantic review.
export function checkSource(text: string, source: string) {
  const given = measurements(source);
  for (const claim of measurements(text)) {
    if (!given.some((m) => m.unit === claim.unit && m.value === claim.value))
      throw new SoapDraftUnavailableError();
  }
}

// A reviewer must resolve competing values even when the generator and verifier agree.
export function flagCompetingMeasurements(note: z.infer<typeof soapDraftSchema>, transcript: string) {
  const cited = measurements(Object.values(note).join(" "));
  const groups = new Map<string, Map<number, string>>();
  for (const { raw, value, unit } of measurements(transcript)) {
    if (!cited.some((m) => m.unit === unit)) continue;
    const values = groups.get(unit) ?? new Map<number, string>();
    values.set(value, raw);
    groups.set(unit, values);
  }
  const flags = [...groups.values()]
    .filter((g) => g.size > 1)
    .map((g) => "[confirm] " + [...g.values()].join(" / "));
  if (!flags.length) return note;
  const result = soapDraftSchema.safeParse({
    ...note,
    objective: [...flags, note.objective].filter(Boolean).join("\n"),
  });
  if (!result.success) throw new SoapDraftUnavailableError();
  return result.data;
}

export function reviewNote(raw: unknown, transcript: string) {
  const parsed = sourcedNote.safeParse(raw);
  if (!parsed.success) throw new SoapDraftUnavailableError();
  const { note } = parsed.data;
  const spans = transcriptSpans(transcript);
  const evidence = parsed.data.evidence.map((item) => {
    // A provider can echo a numbered line verbatim. Validate both parts
    // against the same immutable sentence before accepting that citation.
    const ref = /^(?:\[(\d+)\](?:\s+([\s\S]+))?|(\d+))$/u.exec(String(item.quote));
    const quote = ref ? spans[Number(ref[1] ?? ref[3]) - 1] : String(item.quote);
    if (!quote || (ref?.[2] && normalize(ref[2]) !== normalize(quote))) {
      throw new SoapDraftUnavailableError();
    }
    return { section: item.section, quote };
  });
  const source = normalize(transcript);
  const words = (value: string) =>
    normalize(value)
      .replace(/[.,;:!?](?=\s|$)/gu, "")
      .trim();
  if (
    !Object.values(note).some((s) => s.trim()) ||
    evidence.some((item) => !words(item.quote) || !words(source).includes(words(item.quote)))
  )
    throw new SoapDraftUnavailableError();
  for (const section of soapDraftSchema.keyof().options) {
    if (!note[section].trim()) continue;
    const quotes = evidence.filter((item) => item.section === section);
    if (!quotes.length) throw new SoapDraftUnavailableError();
    checkSource(note[section], quotes.map((item) => item.quote).join(". "));
  }
  return note;
}

export { sourceRules } from "../assistant/prompts/clinical-safety";
