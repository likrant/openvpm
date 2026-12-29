import { sourceSentences } from "./clinical-context";
import { z } from "zod";
import type { VoiceCommand } from "./voice-command";

export const clinicalActionSchema = z
  .object({
    kind: z.enum(["prescription", "procedure", "followUp"]),
    status: z.enum(["planned", "performed", "cancelled", "uncertain"]),
    name: z.string().trim().min(1).max(255),
    dosage: z.string().trim().max(128).nullable(),
    frequency: z.string().trim().max(128).nullable(),
    quote: z.string().trim().min(1).max(1200),
  })
  .strict();
export type ClinicalAction = z.infer<typeof clinicalActionSchema>;
export const clinicalActions = z.array(clinicalActionSchema).max(16);
const key = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

export function reviewActions(items: ClinicalAction[], text: string, supported: readonly boolean[] = []) {
  const sentences = sourceSentences(text);
  const source = key(text);
  const identity = (a: ClinicalAction) => key(a.name);
  const cancelled = new Set(items.filter((a) => a.status === "cancelled").map(identity));
  return items.map((action, i) => {
    const clauses = sourceSentences(action.quote).filter((part) => key(part).includes(key(action.name)));
    // A clipped quotation can hide "not", "yesterday" or a condition.
    const excerpt = clauses[0] ?? action.quote;
    const matches = sentences.filter((line) => key(line).includes(key(excerpt)));
    const full = matches.length === 1 ? matches[0]! : "";
    const evidence = full && full.length <= 1200 ? full : action.quote;
    const quote = key(evidence);
    const verified =
      !!full && full.length <= 1200 && source.includes(key(action.quote)) && clauses.length === 1;
    const supportedField = (value: string | null) =>
      value && verified && quote.includes(key(value)) ? value : null;
    const unsafe =
      supported.length !== items.length ||
      !supported[i] ||
      !verified ||
      !supportedField(action.name) ||
      !!(action.dosage && !supportedField(action.dosage)) ||
      !!(action.frequency && !supportedField(action.frequency));
    const status: ClinicalAction["status"] = cancelled.has(identity(action))
      ? "cancelled"
      : unsafe
        ? "uncertain"
        : action.status;
    return {
      ...action,
      quote: evidence,
      status,
      dosage: unsafe ? null : supportedField(action.dosage),
      frequency: unsafe ? null : supportedField(action.frequency),
    };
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
    kind: "record_new",
    query: null,
    species: null,
    sex: null,
    scheduleScope: null,
    client: { firstName: null, lastName: null, phone: null, email: null, address: null, city: null },
    patient: { name: null, breed: null, color: null, microchipNumber: null, dob: null },
    record: {
      type: target === "procedures" ? "procedure" : "prescription",
      name: action.name,
      dosage: action.dosage,
      frequency: action.frequency,
      instructions: null,
      quantity: null,
      startDate: null,
      endDate: null,
      productName: null,
      lotNumber: null,
      manufacturer: null,
      nextDueDate: null,
      description: null,
      anesthesiaUsed: null,
      durationMinutes: null,
      notes: null,
    },
  };
}

export const clinicalExample = {
  kind: "procedure",
  status: "planned",
  name: "ultrasound",
  dosage: null,
  frequency: null,
  quote: "Plan an ultrasound next week",
} satisfies ClinicalAction;
