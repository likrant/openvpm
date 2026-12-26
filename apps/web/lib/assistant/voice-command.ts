import { z } from "zod";
import { PATIENT_SPECIES } from "@/lib/patients/species";

const text = (max: number) => z.string().trim().max(max).nullable();
/** Provider suggestions are data. Only these local destinations are allowed. */
export const voiceCommandSchema = z.object({
  kind: z.enum(["none", "client_search", "patient_search", "schedule", "client_new", "patient_new", "fill_client", "fill_patient", "record_new", "record_fill"]),
  query: text(128),
  species: z.enum(PATIENT_SPECIES).nullable(),
  sex: z.enum(["male", "female", "male_neutered", "female_spayed"]).nullable(),
  scheduleScope: z.enum(["mine", "all"]).nullable(),
  client: z.object({ firstName: text(128), lastName: text(128), phone: text(32), email: text(254), address: text(255), city: text(128) }).strict(),
  patient: z.object({ name: text(128), breed: text(128), color: text(64), microchipNumber: text(64), dob: text(10) }).strict(),
  record: z.object({
    type: z.enum(["prescription", "vaccination", "procedure"]),
    name: text(255), dosage: text(128), frequency: text(128), instructions: text(5000), quantity: text(32),
    startDate: text(10), endDate: text(10), productName: text(255), lotNumber: text(128), manufacturer: text(255), nextDueDate: text(10),
    description: text(2000), anesthesiaUsed: text(255), durationMinutes: text(8), notes: text(2000),
  }).strict().nullable().optional(),
}).strict();
export type VoiceCommand = z.infer<typeof voiceCommandSchema>;

export function authorizeVoiceCommand(command: VoiceCommand | null | undefined, role: string, context: string, hasAttachments: boolean, source = ""): VoiceCommand | null {
  if (!command || command.kind === "none" || hasAttachments) return null;
  if (command.kind === "schedule" && command.scheduleScope === "all" && role !== "admin") return null;
  if (command.kind === "schedule" && !command.scheduleScope) return null;
  if (command.kind === "fill_client" && context !== "client_new") return null;
  if (command.kind === "fill_patient" && context !== "patient_new") return null;
  if ((command.kind === "record_new" || command.kind === "record_fill") && !command.record) return null;
  if (command.kind === "record_new" || command.kind === "record_fill") {
    if (/скас|відмін|отмен|cancel|withdraw|не признач|не дава|do not give|hold off/iu.test(source)) return null;
    if (command.record?.type === "procedure" && /план|завтра|пізніше|наступн|tomorrow|plan|later|next week/iu.test(source)) return null;
  }
  if (command.kind === "record_fill" && context !== "records") return null;
  if (command.kind === "client_search" && !command.query) return null;
  if (command.kind === "patient_search" && !command.query && !command.species && !command.sex) return null;
  // An age or a date of service cannot establish a date of birth.
  const dob = command.patient.dob;
  if (dob) {
    const written = source.match(/(?:born|birth|dob|народився|народилася|народження|nacimiento|nascita|nașterii)\s*[:=-]?\s*(\d{4}-\d{2}-\d{2})(?!\d)/iu);
    if (written?.[1] !== dob || !z.iso.date().safeParse(dob).success) {
      return { ...command, patient: { ...command.patient, dob: null } };
    }
  }
  return command;
}

/** Plain male/female defaults to intact; the UI identifies this as an assumption. */
export function voicePatientSexForForm(sex: VoiceCommand["sex"]): VoiceCommand["sex"] {
  return sex;
}
