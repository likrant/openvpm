import { needsClarification, unsafeClinicalContext } from "./clinical-context";
import { z } from "zod";
import type { VoiceCommand } from "./voice-command";

export const clinicalActionSchema = z.object({
  kind: z.enum(["prescription", "procedure", "followUp"]),
  status: z.enum(["planned", "performed", "cancelled", "uncertain"]),
  name: z.string().trim().min(1).max(255),
  dosage: z.string().trim().max(128).nullable(),
  frequency: z.string().trim().max(128).nullable(),
  quote: z.string().trim().min(1).max(1200),
}).strict();
export type ClinicalAction = z.infer<typeof clinicalActionSchema>;
export const clinicalActions = z.array(clinicalActionSchema).max(16);
const key = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

export function reviewActions(items: ClinicalAction[], text: string) {
  const sentences = text.split(/(?<=[.!?;])\s+|\n+/u);
  // A routine examination may be omitted when other procedures are present.
  // Only surface a unique, standalone statement for native clinician review.
  const exams = sentences.filter(line => /\bexam(?:ination)?\b|огляд/iu.test(line));
  const exam = exams.length === 1 && exams[0]!.trim().match(
    /^(?:we (?:performed|completed) (?:an?|the) (exam(?:ination)?)|(?:ми )?провели (огляд))[.!]?$/iu,
  );
  if (exam && items.length < 16 &&
      !items.some(a => /\bexam(?:ination)?\b|огляд/iu.test(a.name)) &&
      !/correction|mistake|actually|wrong patient|помил|виправ|іншого пацієнта/iu.test(text)) {
    items = [...items, {
      kind: "procedure", status: "performed", name: (exam[1] ?? exam[2])!, quote: exam[0],
      dosage: null, frequency: null,
    }];
  }
  // Recover a single explicit availability request omitted by extraction.
  // Never synthesize a booking, a date or a patient from this text.
  if (items.length < 16 && !items.some(a => a.kind === "followUp")) {
    const requests = sentences.filter(sentence =>
      /^(?:check (?:availability|.*\bfor a follow[- ]up\b)|покажи (?:час|вільні години) на повторний прийом)/iu.test(sentence.trim()) &&
      !/(?:cancel|don't|do not|скасу|не треба|не потрібно)/iu.test(sentence));
    const quote = requests.length === 1 ? requests[0]!.trim() : "";
    const name = quote.match(/\bfollow[- ]up\b|повторний прийом/iu)?.[0];
    if (name && quote.length <= 1200) items = [...items, {
      kind: "followUp", status: "planned", name, quote, dosage: null, frequency: null,
    }];
  }
  const source = key(text);
  const identity = (a: ClinicalAction) => key(a.name);
  const cancelled = new Set(items.filter(a => a.status === "cancelled").map(identity));
  return items.map(action => {
    const clauses = action.quote.split(/(?<=[.!?;])\s+|\n+/u).filter(part => key(part).includes(key(action.name)));
    // A clipped quotation can hide "not", "yesterday" or a condition.
    const excerpt = clauses[0] ?? action.quote;
    const matches = sentences.filter(line => key(line).includes(key(excerpt)));
    const full = matches.length === 1 ? matches[0]! : "";
    const evidence = full && full.length <= 1200 ? full : action.quote;
    const quote = key(evidence);
    const verified = !!full && full.length <= 1200 && source.includes(key(action.quote)) && clauses.length === 1;
    const supported = (value: string | null) => value && verified && quote.includes(key(value)) ? value : null;
    const later = sentences.slice(sentences.indexOf(full) + 1);
    const revoked = later.some(line => key(line).includes(identity(action)) && unsafeClinicalContext(line));
    const negated = /cancel|withdraw|скас|відмін|отмен|передум/iu.test(quote);
    const unsafe = needsClarification(text) || revoked || unsafeClinicalContext(quote, action.kind === "followUp") ||
      later.some(line => /^(?:cancel (?:that|it)|скасуй це|отмени это|передум|не треба|не нужно|не (?:дава|признач|назнач)|(?:do not|don['’]t) (?:give|prescribe)|hold off|не \d|not \d)/iu.test(line.trim()));
    const planned = /plan|tomorrow|next week|later|план|завтра|наступн|пізніше/iu.test(quote);
    const completed = /performed|completed|already|we did|done|провел|зробил|виконал|виконано|завершено|зроблено/iu.test(quote);
    let status = action.status;
    if (cancelled.has(identity(action)) || negated) status = "cancelled";
    else if (unsafe || !verified || !supported(action.name) ||
      (action.status === "performed" && (!completed || planned)) ||
      (action.dosage && !supported(action.dosage)) || (action.frequency && !supported(action.frequency))) status = "uncertain";
    return { ...action, quote: evidence, status, dosage: unsafe ? null : supported(action.dosage), frequency: unsafe ? null : supported(action.frequency) };
  });
}

// Planned procedures can only be scheduled. Only explicitly completed procedures
// can reach the form that creates a historical medical record.
export function actionTarget(action: ClinicalAction) {
  if (action.status === "planned") return action.kind === "prescription" ? "prescriptions" : "schedule";
  if (action.kind === "procedure" && action.status === "performed") return "procedures";
  return null;
}

export function recordCommand(action: ClinicalAction): VoiceCommand | null {
  const target = actionTarget(action);
  if (!target || target === "schedule") return null;
  return {
    kind: "record_new", query: null, species: null, sex: null, scheduleScope: null,
    client: { firstName: null, lastName: null, phone: null, email: null, address: null, city: null },
    patient: { name: null, breed: null, color: null, microchipNumber: null, dob: null },
    record: {
      type: target === "procedures" ? "procedure" : "prescription",
      name: action.name, dosage: action.dosage, frequency: action.frequency,
      instructions: null, quantity: null, startDate: null, endDate: null, productName: null,
      lotNumber: null, manufacturer: null, nextDueDate: null, description: null,
      anesthesiaUsed: null, durationMinutes: null, notes: null,
    },
  };
}

export const clinicalExample = {
  kind: "procedure", status: "planned", name: "ultrasound", dosage: null, frequency: null,
  quote: "Plan an ultrasound next week",
} satisfies ClinicalAction;
