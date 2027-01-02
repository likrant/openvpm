import { SCRIBE_CORRECTION_MAX_LENGTH } from "./policy";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { validateCorrection } from "./visit-correction";

export const recoveryInput = z.object({
  appointmentId: z.string().guid(),
  patientId: z.string().guid(),
  action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("save"), instruction: z.string().max(SCRIBE_CORRECTION_MAX_LENGTH), proposal: z.unknown(), version: z.string().max(300000) }),
    z.object({ kind: z.literal("restore"), token: z.string().max(500000), version: z.string().max(300000) }),
  ]),
});

// Only the sealed envelope leaves the server for persistent browser storage.
export function recoverCorrection(input: z.infer<typeof recoveryInput>, practice: string, actor: string, secret: string) {
  const { action, appointmentId, patientId } = input;
  const key = createHmac("sha256", secret)
    .update(JSON.stringify(["scribe-correction-v1", practice, actor, appointmentId, patientId])).digest();
  const version = createHmac("sha256", key).update(action.version).digest("base64url");
  if (action.kind === "save") {
    const expires = Date.now() + 86400000;
    const proposal = action.proposal === null ? null : validateCorrection(action.proposal);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = cipher.update(JSON.stringify({ instruction: action.instruction, proposal, version, expires }));
    const token = Buffer.concat([iv, data, cipher.final(), cipher.getAuthTag()]).toString("base64url");
    return { kind: "saved" as const, token, expires };
  }
  const bytes = Buffer.from(action.token, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(-16));
  const body = Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]);
  const draft = JSON.parse(body.toString());
  if (draft.expires <= Date.now()) return { kind: "expired" as const };
  const stale = draft.version !== version;
  return { kind: "restored" as const, instruction: z.string().max(SCRIBE_CORRECTION_MAX_LENGTH).parse(draft.instruction),
    stale, proposal: stale || !draft.proposal ? null : validateCorrection(draft.proposal) };
}
