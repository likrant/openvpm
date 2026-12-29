import { z } from "zod";
import { soapDraftSchema, SOAP_DRAFT_EXAMPLE, SoapDraftUnavailableError } from "@/lib/ai/soap-draft";

// Index immutable transcript sentences. A reference can never resolve to chart
// context, examples or vocabulary supplied elsewhere in the prompt.
export function transcriptSpans(transcript: string) {
  return transcript
    .trim()
    .split(/(?:\r?\n)+|(?<=[.!?;])\s+|(?<=[。！？])/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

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
// A quote proves provenance, not clinical entailment. Reject known unsupported
// additions even when the model returned a real but insufficient quotation.
const withheld =
  /\b(?:no|nu|withhold|withheld|deferred|holding off|hold off|not|cancelled|canceled|defer|without)\b|(?<!\p{L})(?:ні|нет)(?!\p{L})|не признач|не будуть признач|не дава|не застос|поки без|відклад|скасован|утрим|не назнач/u;
const protectedTerms = [
  /\bdrops?\b|крапл|капл/u,
  /\botitis\b|(?<!\p{L})отит/u,
  /\b(?:intravenous(?:ly)?|iv)\b|внутрішньовен|внутривен|в\/в/u,
  /\b(?:orally|po|per os|by mouth)\b|перораль|через рот/u,
  /\bcytolog\w*|цитолог/u,
  /nasal (?:flush|lavage)|промивання нос/u,
  /\b(?:injury|trauma)\b|травм/u,
];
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
  return Array.from(value.matchAll(pattern), ([, amount, unit, per]) =>
    [Number(amount), units.get(unit!) ?? unit, per && (units.get(per) ?? per)].join(":"),
  );
}

export function checkSource(text: string, source: string) {
  const given = normalize(source);
  const proposed = normalize(text);
  const supported = new Set(measurements(given));
  if (measurements(proposed).some((value) => !supported.has(value))) throw new SoapDraftUnavailableError();

  // Match a negation to its subject, not to an unrelated sentence in the same visit.
  const statements = (value: string) =>
    value
      // A standalone reply before a comma does not negate the following independent clause.
      .replace(/(^|[.!?]\s+)(no|ні|нет|nu),\s+(?=(?:she|he|it|they|we|I|вона|він|он|она)\s)/giu, "$1$2. ")
      .split(/(?<=[.!;])\s+|(?<=\?)(?!\s+(?:no|ні|нет|nu)(?=[.!]|$))\s+|(?<!\?)\n+/iu)
      .map(normalize);
  const claims = statements(text);
  for (const statement of statements(source)) {
    if (!withheld.test(statement)) continue;
    // Bound a generic match to the words adjacent to the negation.
    // A trailing answer negates the question's predicate, not its final adjunct.
    const question = statement.split("?")[0]!;
    const parts = statement.split(withheld);
    const words = (part = "") => part.match(/[\p{L}][\p{L}\d-]{3,}/gu) ?? [];
    const subjects = parts.flatMap((part, i) => {
      if (!i) return [];
      const before = parts[i - 1]?.trimEnd();
      return [before?.endsWith(",") ? undefined : words(before).at(-1), words(part)[0]];
    });
    const answered = /\?\s+(?:no|ні|нет|nu)[.!]*$/iu.test(statement);
    const questionWords = new Set(
      words(question.replace(/\s+(?:at|after|before|during|since|from)\s+[^,?]+$/iu, "")),
    );
    for (const claim of claims) {
      const mentionsSubject =
        (answered
          ? words(claim).some((word) => questionWords.has(word))
          : subjects.some((word) => word && claim.split(/[^\p{L}\d-]+/u).includes(word))) ||
        protectedTerms.some((term) => term.test(statement) && term.test(claim));
      if (mentionsSubject && (!withheld.test(claim) || /will (?:start|give)|почнемо|призначимо/u.test(claim)))
        throw new SoapDraftUnavailableError();
    }
  }
  if (protectedTerms.some((term) => term.test(proposed) && !term.test(given))) {
    throw new SoapDraftUnavailableError();
  }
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
    // A standalone answer has no subject without its immediately preceding question.
    const index = ref ? Number(ref[1] ?? ref[3]) - 1 : -1;
    const question = spans[index - 1];
    if (question?.endsWith("?") && /^(no|ні|нет|nu)[.!]?$/iu.test(quote)) {
      return { section: item.section, quote: question + " " + quote };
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
  // Check corrections against the complete transcript, including adjacent segments.
  const numbers = (
    Object.values(note)
      .join(" ")
      .replace(/(\d),(\d)/g, "$1.$2")
      .match(/\d+(?:\.\d+)?/g) ?? []
  ).map(Number);
  for (const [, oldValue, replacement] of source.matchAll(
    /(\d+(?:[.,]\d+)?)\s*(?:[\p{L}°%]+(?:\/[\p{L}]+)?)?\s*[,.;—-]?\s*(?:sorry|i mean|correction|вибачте|перепрошую|точніше|виправляю)\s*[,.:—-]?\s*(\d+(?:[.,]\d+)?)/gu,
  )) {
    const old = Number(oldValue!.replace(",", "."));
    const next = Number(replacement!.replace(",", "."));
    if (old !== next && numbers.includes(old)) throw new SoapDraftUnavailableError();
  }
  // Recognition can lose the word "sorry" or even the decimal point. Do
  // not decide between two weights without a clear correction in the source.
  const weights = [
    ...transcript
      .toLowerCase()
      .matchAll(/(\d+(?:[.,]\d+)?)\s*(?:kg|кг|kilograms?|кілограм[аиів]*)(?![\p{L}])/gu),
  ];
  if (new Set(weights.map((match) => Number(match[1]!.replace(",", ".")))).size > 1) {
    const last = weights.at(-1)!;
    const prefix = transcript.slice(0, last.index).toLowerCase();
    if (
      !/(?:sorry|i mean|correction|вибачте|перепрошую|точніше|виправляю)\s*[,.:—-]?\s*$/u.test(prefix) ||
      !numbers.includes(Number(last[1]!.replace(",", ".")))
    ) {
      const flagged = soapDraftSchema.safeParse({
        ...note,
        objective: ["[confirm] " + weights.map((m) => m[0]).join(" / "), note.objective]
          .filter(Boolean)
          .join("\n"),
      });
      if (!flagged.success) throw new SoapDraftUnavailableError();
      note.objective = flagged.data.objective;
    }
  }
  // Keep the original qualifier visible even if the generated plan lost it.
  const availability = transcript.match(
    /(?:якщо\s+(?:буде\s+)?вільно|покажи вільні години|if (?:it['’]s |there is (?:a )?)?(?:free|available|an opening)|if there['’]s (?:an opening|a slot))/iu,
  );
  if (
    availability &&
    /(?:\b(?:booked|scheduled|confirmed)\b|заплановано на|записано на|заброньовано)/iu.test(note.plan)
  ) {
    throw new SoapDraftUnavailableError();
  }
  if (availability && !normalize(note.plan).includes(normalize(availability[0]))) {
    const clarified = soapDraftSchema.safeParse({
      ...note,
      plan: [note.plan, "[confirm] “" + availability[0] + "”"].filter(Boolean).join("\n"),
    });
    if (!clarified.success) throw new SoapDraftUnavailableError();
    return clarified.data;
  }
  return note;
}

export { sourceRules } from "../assistant/prompts/clinical-safety";
