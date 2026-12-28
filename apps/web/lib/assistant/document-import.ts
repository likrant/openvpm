import { ASSISTANT_FILE_MAX, ASSISTANT_FILE_TYPES } from "./proposal";
import { z } from "zod";

/** A clinician chooses one patient per source and approves these exact fields. */
export const documentImportBaseSchema = z.object({
  patientId: z.string().uuid(),
  appointmentId: z.string().uuid().optional(),
  original: z.object({
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    mimeType: z.enum(ASSISTANT_FILE_TYPES),
    size: z.number().int().positive().max(ASSISTANT_FILE_MAX),
  }).strict().optional(),
  language: z.enum(["en", "uk", "ro", "it", "es-419"]),
  destination: z.enum(["lab_results", "medical_record"]),
  title: z.string().trim().min(1).max(200),
  sourceDate: z.string().trim().max(120),
  findings: z.array(z.object({
    label: z.string().trim().min(1).max(255),
    value: z.string().trim().max(128),
    unit: z.string().trim().max(32),
    reference: z.string().trim().max(160),
    page: z.number().int().positive().nullable(),
  }).strict()).max(40),
  uncertainty: z.string().trim().max(3000),
}).strict();
export type DocumentImportPlan = z.infer<typeof documentImportBaseSchema>;
export function hasDocumentValues(plan: DocumentImportPlan) {
  return plan.findings.some(f => f.value.trim().length > 0);
}

export const documentImportPlanSchema = documentImportBaseSchema.refine(plan => hasDocumentValues(plan) || plan.uncertainty, "Enter reviewed content.").refine(plan => plan.destination !== "lab_results" || plan.findings.every(f => !f.value || `${plan.title}: ${f.label}`.length <= 255), "A lab test name is too long.").refine(plan => documentChartText(plan).length <= 20000, "Document text is too long.");

/** Preserve source text including reference ranges which are not numeric bounds. */
export function documentChartText(plan: DocumentImportPlan): string {
  const labels = {
    en: ["Document", "Source date", "Reference", "Page", "Uncertainty"],
    uk: ["Документ", "Дата документа", "Норма", "Сторінка", "Невизначеність"],
    ro: ["Document", "Data sursei", "Referință", "Pagină", "Incertitudine"],
    it: ["Documento", "Data originale", "Riferimento", "Pagina", "Incertezza"],
    "es-419": ["Documento", "Fecha de origen", "Referencia", "Página", "Incertidumbre"],
  }[plan.language];
  return [
    `${labels[0]}: ${plan.title}`,
    ...(plan.sourceDate ? [`${labels[1]}: ${plan.sourceDate}`] : []),
    ...plan.findings.map(f => [f.label, f.value, f.unit, f.reference ? `${labels[2]}: ${f.reference}` : "", f.page ? `${labels[3]}: ${f.page}` : ""].filter(Boolean).join(" | ")),
    ...(plan.uncertainty ? [`${labels[4]}: ${plan.uncertainty}`] : []),
  ].join("\n");
}

/** Only propose a single unambiguous numeric replacement for the selected row. */
export function replacementValue(text: string): string | null {
  const phrase = text.trim().replace(/[.!?]$/, "");
  const number = /^(-?\d+(?:[.,]\d+)?)(?:\s*[,;]?\s+(?:not|не|а не)\s+-?\d+(?:[.,]\d+)?)?$/iu.exec(phrase);
  return number?.[1] ?? null;
}
