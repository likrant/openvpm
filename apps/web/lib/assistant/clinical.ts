import { z } from "zod";
const target = {
  patientId: z.string().uuid(),
  appointmentId: z.string().uuid(),
};
export const sections = [
  "subjective",
  "objective",
  "assessment",
  "plan",
] as const;
const field = z.string().trim().min(1);
export const soapCommand = z
  .object({
    ...target,
    kind: z.enum(["soap.prepare", "soap.update"]),
    noteId: z.string().uuid().optional(),
    expectedRevision: z.number().int().nonnegative(),
    subjective: z.string(),
    objective: z.string(),
    assessment: z.string(),
    plan: z.string(),
  })
  .strict()
  .refine((c) => sections.some((k) => c[k].trim()))
  .refine((c)=>sections.every(k=>!c[k].includes("[confirm]")));
export const prescriptionCommand = z
  .object({
    ...target,
    kind: z.literal("prescription.create"),
    medicationName: field,
    dosage: field,
    frequency: field,
    startDate: z.string().date(),
    endDate: z.string().date().optional(),
    instructions: z.string().trim().optional(),
  })
  .strict();
export type Clinical =
  | z.infer<typeof soapCommand>
  | z.infer<typeof prescriptionCommand>;
export const clinicalKind = (kind: string) =>
  kind === "prescription.create" ||
  kind === "soap.prepare" ||
  kind === "soap.update";
export function isClinical(c: { kind: string }): c is Clinical {
  return clinicalKind(c.kind) && "appointmentId" in c;
}
