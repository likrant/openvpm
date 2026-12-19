import { z } from "zod";

/** Model output is a proposal only. It is never executed as a command. */
export const assistantProposalSchema = z.object({
  reply: z.string().max(4000),
  intent: z.enum(["registration", "visit_note", "other"]),
  requestedActions: z.array(z.enum(["client.find", "patient.find", "client.create", "patient.create", "visit.note"])).max(5),
  owner: z.object({ name: z.string().max(200).nullable(), phone: z.string().max(80).nullable() }),
  patient: z.object({ name: z.string().max(200).nullable(), species: z.string().max(80).nullable(), breed: z.string().max(120).nullable(), sex: z.string().max(80).nullable(), age: z.string().max(80).nullable() }),
  missing: z.array(z.string().max(200)).max(12),
  uncertainty: z.array(z.string().max(300)).max(12),
}).strict();

export type AssistantProposal = z.infer<typeof assistantProposalSchema>;
export const ASSISTANT_TEXT_MAX = 12000;
export const ASSISTANT_FILE_MAX = 3 * 1024 * 1024;
export const ASSISTANT_FILES_MAX = 3;

/** Check bytes, not just the browser-supplied MIME type. */
export function decodeAssistantFile(file: { mimeType: string; data: string }): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.data) || file.data.length % 4 !== 0 || file.data.length > Math.ceil(ASSISTANT_FILE_MAX / 3) * 4) throw new Error("Invalid file");
  const bytes = Buffer.from(file.data, "base64");
  if (!bytes.length || bytes.length > ASSISTANT_FILE_MAX || bytes.toString("base64") !== file.data) throw new Error("Invalid file");
  const matches = file.mimeType === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff :
    file.mimeType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) :
    file.mimeType === "application/pdf" ? bytes.subarray(0, 5).toString("ascii") === "%PDF-" : false;
  if (!matches) throw new Error("Unsupported or invalid file");
  return bytes;
}

/** Server-owned, non-executable action list. No model output can enable a write. */
export function proposedActions(requested: AssistantProposal["requestedActions"]) {
  return [...new Set(requested)].map(id => ({ id, executable: false as const, reason: "not_implemented" as const }));
}
