import { clinicalActions, clinicalExample } from "./clinical-actions";
import { z } from "zod";
import { voiceCommandSchema } from "./voice-command";

export const ASSISTANT_TEXT_MAX = 12000;
export const ASSISTANT_FILE_MAX = 3 * 1024 * 1024;
export const ASSISTANT_FILES_MAX = 3;

export const ASSISTANT_FILE_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
export const ASSISTANT_BASE64_MAX = Math.ceil(ASSISTANT_FILE_MAX / 3) * 4;

/** Model output is a proposal only. It is never executed as a command. */
export const assistantProposalSchema = z
  .object({
    clinical: clinicalActions.optional(),
    navigation: voiceCommandSchema.nullable().optional(),
    reply: z.string().max(4000),
    intent: z.enum(["registration", "visit_note", "other"]),
    requestedActions: z
      .array(z.enum(["client.find", "patient.find", "client.create", "patient.create", "visit.note"]))
      .max(5),
    owner: z.object({
      name: z.string().max(200).nullable(),
      firstName: z.string().max(128).nullable(),
      lastName: z.string().max(128).nullable(),
      phone: z.string().max(80).nullable(),
    }),
    patient: z.object({
      name: z.string().max(200).nullable(),
      species: z.string().max(80).nullable(),
      breed: z.string().max(120).nullable(),
      sex: z.string().max(80).nullable(),
      age: z.string().max(80).nullable(),
    }),
    documents: z
      .array(
        z
          .object({
            fileNumber: z.number().int().min(1).max(ASSISTANT_FILES_MAX),
            type: z.enum([
              "urinalysis",
              "coprogram",
              "blood_count",
              "blood_chemistry",
              "consultation",
              "treatment",
              "other",
            ]),
            title: z.string().max(200),
            ownerName: z.string().max(200).nullable(),
            patientName: z.string().max(200).nullable(),
            sourceDate: z.string().max(120).nullable(),
            findings: z
              .array(
                z
                  .object({
                    label: z.string().max(160),
                    value: z.string().max(300),
                    unit: z.string().max(80).nullable(),
                    reference: z.string().max(160).nullable(),
                    page: z.number().int().positive().nullable(),
                  })
                  .strict(),
              )
              .max(40),
            uncertainty: z.array(z.string().max(300)).max(12),
          })
          .strict(),
      )
      .max(ASSISTANT_FILES_MAX),
    missing: z.array(z.string().max(200)).max(12),
    uncertainty: z.array(z.string().max(300)).max(12),
  })
  .strict();

export type AssistantProposal = z.infer<typeof assistantProposalSchema>;
// Stored legacy turns may omit navigation or clinical actions. New model replies must include both.
export const assistantResponseSchema = assistantProposalSchema.extend({
  clinical: clinicalActions,
  navigation: voiceCommandSchema.nullable(),
});
export type AssistantResponse = z.infer<typeof assistantResponseSchema>;

export const handwrittenExample = {
  clinical: [],
  navigation: null,
  reply: "Check the owner and pet matches before creating anything. Please clarify the illegible line.",
  intent: "other",
  requestedActions: ["client.find", "patient.find"],
  owner: { name: "Example", firstName: null, lastName: "Example", phone: null },
  patient: { name: "Sample", species: null, breed: null, sex: null, age: null },
  documents: [
    {
      fileNumber: 1,
      type: "consultation",
      title: "Historical visit",
      ownerName: "Example",
      patientName: "Sample",
      sourceDate: null,
      findings: [
        { label: "Planned follow-up", value: "return Friday", unit: null, reference: null, page: 1 },
      ],
      uncertainty: ["Illegible line below follow-up"],
    },
  ],
  missing: ["Owner phone"],
  uncertainty: [],
} satisfies AssistantResponse;

/** Check bytes, not just the browser-supplied MIME type. */
export function decodeAssistantFile(file: { mimeType: string; data: string }): Uint8Array {
  if (
    !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data) ||
    file.data.length % 4 !== 0 ||
    file.data.length > ASSISTANT_BASE64_MAX
  )
    throw new Error("Invalid file");
  const bytes = Buffer.from(file.data, "base64");
  if (!bytes.length || bytes.length > ASSISTANT_FILE_MAX || bytes.toString("base64") !== file.data)
    throw new Error("Invalid file");
  const matches =
    file.mimeType === "image/jpeg"
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : file.mimeType === "image/png"
        ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : file.mimeType === "application/pdf"
          ? bytes.subarray(0, 5).toString("ascii") === "%PDF-"
          : false;
  if (!matches) throw new Error("Unsupported or invalid file");
  return bytes;
}

/** Server-owned, non-executable action list. No model output can enable a write. */
export function proposedActions(requested: AssistantProposal["requestedActions"]) {
  return [...new Set(requested)].map((id) => ({
    id,
    executable: false as const,
    reason: "not_implemented" as const,
  }));
}

/** Destinations are assigned by the server, not supplied by the model. */
export function documentDestination(type: AssistantProposal["documents"][number]["type"]) {
  if (["urinalysis", "coprogram", "blood_count", "blood_chemistry"].includes(type))
    return "lab_results" as const;
  if (["consultation", "treatment"].includes(type)) return "medical_record" as const;
  return "unclassified" as const;
}

/** More than one source must never be treated as one identity automatically. */
export function multipleDocumentIdentities(
  files: number,
  documents: AssistantProposal["documents"],
  history: { role: string; content: string }[],
): boolean {
  if (files > 1 || documents.length > 1) return true;
  let earlierWithDocuments = 0;
  for (const turn of history) {
    if (turn.role !== "assistant") continue;
    try {
      const value: unknown = JSON.parse(turn.content);
      if (!value || typeof value !== "object") continue;
      const record = value as Record<string, unknown>;
      if (record.identityReviewRequired === true) return true;
      if (Array.isArray(record.documents) && record.documents.length) earlierWithDocuments++;
    } catch {
      /* Assistant prose is not a trusted proposal. */
    }
  }
  return files > 0 && earlierWithDocuments > 0;
}

export function clearCombinedIdentity(proposal: AssistantProposal): AssistantProposal {
  return {
    ...proposal,
    owner: { name: null, firstName: null, lastName: null, phone: null },
    patient: { name: null, species: null, breed: null, sex: null, age: null },
  };
}

/** Every newly attached file must have exactly one numbered description. */
export function hasIncompleteDocumentCoverage(files: number, documents: { fileNumber: number }[]): boolean {
  const numbers = documents.map((document) => document.fileNumber);
  return (
    files > 0 &&
    (new Set(numbers).size !== files ||
      numbers.length !== files ||
      numbers.some((number) => number < 1 || number > files))
  );
}

export const actionExample = {
  ...handwrittenExample,
  intent: "visit_note",
  reply: "Review the proposed action.",
  requestedActions: [],
  clinical: [clinicalExample],
  documents: [],
  missing: [],
  uncertainty: [],
  owner: { name: null, firstName: null, lastName: null, phone: null },
  patient: { name: null, species: null, breed: null, sex: null, age: null },
} satisfies AssistantResponse;

export const navigationExample = {
  ...actionExample,
  intent: "other",
  reply: "Review the procedure form.",
  clinical: [],
  navigation: {
    kind: "record_fill",
    query: null,
    species: null,
    sex: null,
    scheduleScope: null,
    client: { firstName: null, lastName: null, phone: null, email: null, address: null, city: null },
    patient: { name: null, breed: null, color: null, microchipNumber: null, dob: null },
    record: {
      type: "procedure",
      name: "Sample procedure",
      dosage: null,
      frequency: null,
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
  },
} satisfies AssistantResponse;
