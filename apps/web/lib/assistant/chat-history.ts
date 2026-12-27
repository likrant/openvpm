import { z } from "zod";
import { ASSISTANT_TEXT_MAX, ASSISTANT_FILES_MAX, assistantProposalSchema } from "./proposal";
import { voiceCommandSchema } from "./voice-command";

export const assistantChatTurnSchema = z
  .object({
    text: z.string().max(ASSISTANT_TEXT_MAX),
    patientContextId: z.string().uuid().nullable().optional(),
    appointmentId: z.string().uuid().nullable().optional(),
    hadAttachments: z.boolean(),
    sourceDigests: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .max(ASSISTANT_FILES_MAX)
      .optional(),
    proposal: assistantProposalSchema,
    navigation: voiceCommandSchema.nullable(),
    identityReviewRequired: z.boolean(),
    documentCoverageIncomplete: z.boolean(),
  })
  .strict();
export const assistantChatTurnsSchema = z.array(assistantChatTurnSchema).max(50);
export type AssistantChatTurn = z.infer<typeof assistantChatTurnSchema>;

/** A bounded prompt contains only previously stored text and model proposals. */
export function chatPromptHistory(turns: AssistantChatTurn[]) {
  return turns
    .flatMap((turn) => [
      { role: "user" as const, content: turn.text || "Document attached" },
      {
        role: "assistant" as const,
        content: JSON.stringify({ ...turn.proposal, identityReviewRequired: turn.identityReviewRequired }),
      },
    ])
    .slice(-11)
    .map((turn) => ({ ...turn, content: turn.content.slice(0, ASSISTANT_TEXT_MAX) }));
}

type Context = { patientContextId: string | null; appointmentId: string | null };

export function sameVisit(
  turn: Pick<AssistantChatTurn, "patientContextId" | "appointmentId">,
  context: Context,
) {
  return (
    (turn.patientContextId ?? null) === context.patientContextId &&
    (turn.appointmentId ?? null) === context.appointmentId
  );
}

// Only the contiguous suffix belongs to the current context, including in old mixed chats.
export function contextTurns(turns: AssistantChatTurn[], context: Context) {
  let start = turns.length;
  while (start && sameVisit(turns[start - 1]!, context)) start--;
  return turns.slice(start);
}

export const actionScope = (
  actor: string,
  chat: string | null,
  turn: number,
  patient: string | null,
  visit: string | null,
) => JSON.stringify([actor, chat, turn, patient, visit]);
