import { expect, it } from "vitest";
import {
  chatPromptHistory,
  multipleDocumentIdentities,
  actionScope,
  assistantChatTurnSchema,
  contextTurns,
  sameVisit,
} from "../chat-history";
import { handwrittenExample } from "../proposal";

const patient = "ffecf6c2-e474-44fb-b240-6b326121795f";
const visit = "ab0636ee-9cbd-4456-9ade-a648506b1046";
const scope = { patientContextId: patient, appointmentId: visit };
const turn = assistantChatTurnSchema.parse({
  ...scope,
  text: "Synthetic",
  proposal: handwrittenExample,
  hadAttachments: false,
  navigation: null,
  documentCoverageIncomplete: false,
  identityReviewRequired: false,
});

it("never inherits another patient's history, even after switching back", () => {
  const other = { ...turn, patientContextId: visit };
  expect(contextTurns([turn, other], scope)).toEqual([]);
  expect(contextTurns([turn, other, turn], scope)).toEqual([turn]);
});

it("keeps historical unbound messages out of visit summaries", () => {
  const legacy = { ...turn, appointmentId: undefined };
  expect(assistantChatTurnSchema.safeParse(legacy).success).toBe(true);
  expect(sameVisit(legacy, scope)).toBe(false);
  expect(sameVisit(turn, { ...scope, appointmentId: patient })).toBe(false);
  expect(actionScope("u", "c", 2, patient, visit)).not.toBe(actionScope("u", "c", 2, patient, null));
});

it("checks identity outside the model window without inserting synthetic replies", () => {
  const prior = { ...turn, identityReviewRequired: true };
  const turns = [prior, ...Array(5).fill(turn)];
  const history = chatPromptHistory(turns);
  expect(history).toHaveLength(10);
  expect(JSON.parse(history[1]!.content)).toEqual(turn.proposal);
  expect(multipleDocumentIdentities(0, [], turns)).toBe(true);
  expect(multipleDocumentIdentities(1, [], [turn])).toBe(true);
  expect(multipleDocumentIdentities(1, [], [])).toBe(false);
  expect(multipleDocumentIdentities(2, [], [])).toBe(true);
  expect(chatPromptHistory([{ ...turn, proposal: { ...turn.proposal, reply: "x".repeat(12001) } }])).toEqual(
    [],
  );
});
