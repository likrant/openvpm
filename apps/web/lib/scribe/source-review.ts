import { z } from "zod";
import { soapDraftSchema, SOAP_DRAFT_EXAMPLE, SoapDraftUnavailableError } from "@/lib/ai/soap-draft";

// Index immutable transcript sentences. A reference can never resolve to chart
// context, examples or vocabulary supplied elsewhere in the prompt.
export function transcriptSpans(transcript: string) {
  return transcript.trim().split(/(?:\r?\n)+|(?<=[.!?;])\s+/u).map(s => s.trim()).filter(Boolean);
}

export const sourcedNote = z.object({
  note: soapDraftSchema,
  evidence: z.array(z.object({
    section: soapDraftSchema.keyof(),
    quote: z.union([z.number().int().positive(), z.string().trim().min(1).max(2000)]),
  }).strict()).max(80),
}).strict();
export const sourcedExample = {
  note: SOAP_DRAFT_EXAMPLE,
  evidence: soapDraftSchema.keyof().options.map(section => ({ section, quote: 1 })),
} satisfies z.infer<typeof sourcedNote>;

const normalize = (text: string) => text.normalize("NFC").toLowerCase().replace(/[’ʼ]/g, "'").replace(/(\d),(\d)/g, "$1.$2").replace(/\s+/g, " ").trim();
// A quote proves provenance, not clinical entailment. Reject known unsupported
// additions even when the model returned a real but insufficient quotation.
const drops = /\bdrops?\b|крапл|капл/u;
const withheld = /\b(?:no|withhold|withheld|deferred|holding off|hold off|not|cancelled|canceled|defer|without)\b|не признач|не будуть признач|не дава|не застос|поки без|відклад|скасован|утрим|не назнач/u;
const protectedTerms = [
  drops,
  /\botitis\b|(?<!\p{L})отит/u,
  /\b(?:intravenous(?:ly)?|iv)\b|внутрішньовен|внутривен|в\/в/u,
  /\b(?:orally|po|per os|by mouth)\b|перораль|через рот/u,
  /\bcytolog\w*|цитолог/u,
  /nasal (?:flush|lavage)|промивання нос/u,
  /\b(?:injury|trauma)\b|травм/u,
];
export function checkSource(text: string, source: string) {
  const given = normalize(source);
  const proposed = normalize(text);
  if (drops.test(given) && withheld.test(given)) {
    for (const sentence of proposed.split(/[.!?;\n]/u)) {
      if (drops.test(sentence) && (!withheld.test(sentence) ||
          /will (?:start|give)|почнемо|призначимо/u.test(sentence))) {
        throw new SoapDraftUnavailableError();
      }
    }
  }
  if (protectedTerms.some(term => term.test(proposed) && !term.test(given))) {
    throw new SoapDraftUnavailableError();
  }
}

export function reviewNote(raw: unknown, transcript: string) {
  const parsed = sourcedNote.safeParse(raw);
  if (!parsed.success) throw new SoapDraftUnavailableError();
  const { note } = parsed.data;
  const spans = transcriptSpans(transcript);
  const evidence = parsed.data.evidence.map(item => {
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
  const words = (value: string) => normalize(value).replace(/[.,;:!?](?=\s|$)/gu, "").trim();
  if (!Object.values(note).some(s => s.trim()) ||
      evidence.some(item => !words(item.quote) || !words(source).includes(words(item.quote)))) throw new SoapDraftUnavailableError();
  for (const section of soapDraftSchema.keyof().options) {
    if (!note[section].trim()) continue;
    const quotes = evidence.filter(item => item.section === section);
    if (!quotes.length) throw new SoapDraftUnavailableError();
    checkSource(note[section], quotes.map(item => item.quote).join(" "));
  }
  // Check corrections against the complete transcript, including adjacent segments.
  const numbers = (Object.values(note).join(" ").replace(/(\d),(\d)/g, "$1.$2").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  for (const [, oldValue, replacement] of source.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:kg|кг)?\s*[,.;—-]?\s*(?:sorry|i mean|correction|вибачте|перепрошую|точніше|виправляю)\s*[,.:—-]?\s*(\d+(?:[.,]\d+)?)/gu)) {
    const old = Number(oldValue!.replace(",", "."));
    const next = Number(replacement!.replace(",", "."));
    if (old !== next && numbers.includes(old)) throw new SoapDraftUnavailableError();
  }
  // Recognition can lose the word "sorry" or even the decimal point. Do
  // not decide between two weights without a clear correction in the source.
  const weights = [...transcript.toLowerCase().matchAll(/(\d+(?:[.,]\d+)?)\s*(?:kg|кг|kilograms?|кілограм[аиів]*)(?![\p{L}])/gu)];
  if (new Set(weights.map(match => Number(match[1]!.replace(",", ".")))).size > 1) {
    const last = weights.at(-1)!;
    const prefix = transcript.slice(0, last.index).toLowerCase();
    if (!/(?:sorry|i mean|correction|вибачте|перепрошую|точніше|виправляю)\s*[,.:—-]?\s*$/u.test(prefix) ||
        !numbers.includes(Number(last[1]!.replace(",", ".")))) {
      const flagged = soapDraftSchema.safeParse({
        ...note, objective: ["[confirm] " + weights.map(m => m[0]).join(" / "), note.objective].filter(Boolean).join("\n"),
      });
      if (!flagged.success) throw new SoapDraftUnavailableError();
      note.objective = flagged.data.objective;
    }
  }
  // Keep the original qualifier visible even if the generated plan lost it.
  const availability = transcript.match(/(?:якщо\s+(?:буде\s+)?вільно|покажи вільні години|if (?:it['’]s |there is (?:a )?)?(?:free|available|an opening)|if there['’]s (?:an opening|a slot))/iu);
  if (availability && /(?:\b(?:booked|scheduled|confirmed)\b|заплановано на|записано на|заброньовано)/iu.test(note.plan)) {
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

export const sourceRules = `Never infer a diagnosis from symptoms, even as a possibility. A swab does not imply cytology. Do not infer catheter type, procedure site, administration route, treatment, clinical interpretation of a trend or future prescriptions. Include all stated lab results, pending results and requests to check availability. When drops are explicitly withheld, copy the exact negative phrase verbatim in the plan in the source language if it matches the output language, and cite that sentence. Do not add a reason or suggest starting drops later. Preserve cancelled, withheld, planned, performed and conditional actions. Checking availability is never a booking. Keep the exact availability condition and time preference in the plan, never mark an appointment as booked from a request. Use "check availability" or "перевірити наявність вільного часу" for a request, never "scheduled" or "заплановано на". Separate owner observations from exam findings and exclude other patients. Use the final explicit correction. If a replacement value was not supplied, mark it [confirm] instead of reusing the obsolete value.`;
