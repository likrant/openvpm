import { z } from "zod";
import { PATIENT_SPECIES } from "@/lib/patients/species";

const short = (max: number) => z.string().trim().min(1).max(max);
const maybe = (max: number) => z.string().trim().max(max).optional().transform(value => value || undefined);
export const registrationPlanSchema = z.object({
  client: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("existing"), id: z.string().uuid() }).strict(),
    z.object({ kind: z.literal("new"), firstName: short(128), lastName: short(128), phone: maybe(32) }).strict(),
  ]),
  patient: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("existing"), id: z.string().uuid() }).strict(),
    z.object({ kind: z.literal("none") }).strict(),
    z.object({ kind: z.literal("new"), name: short(128), species: z.enum(PATIENT_SPECIES), breed: maybe(128), sex: z.enum(["male", "female", "male_neutered", "female_spayed"]).optional() }).strict(),
  ]),
}).strict().refine(plan => plan.client.kind === "existing" || plan.patient.kind !== "existing", "An existing patient requires an existing client.");
export type RegistrationPlan = z.infer<typeof registrationPlanSchema>;
export function sameIds(a: string[], b: string[]) {
  return a.length === b.length && [...a].sort().every((id, i) => id === [...b].sort()[i]);
}

/** Keep explicit manual edits unless the user chooses to apply AI suggestions. */
export function mergeSuggestion(current: string, previous: string, next: string): string {
  return current === previous ? next : current;
}
