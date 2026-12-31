import { it, expect } from "vitest";
import {
  reviewContext,
  searchQueries,
  cardState,
  canConfirm,
  correctionTarget,
  changeSet,
  type Conversation,
  type Card,
  type Preview,
} from "../../../components/assistant/workspace/model";
import { example } from "../plan";

it("reads multilingual lookup terms alongside stored evidence", () => {
  const terms = ["Майкл Росси", "Michael Rossi"];
  const evidence = example.changes[0]!.evidence;
  expect(searchQueries({ evidence, searchQueries: terms })).toEqual(terms);
  expect(searchQueries({ evidence })).toEqual([]);
});

const owner = {
  id: "owner",
  kind: "client.create",
  title: "Owner",
  status: "draft",
  revision: 1,
} as Card;
const pet = {
  ...owner,
  id: "patient",
  kind: "patient.create",
  status: "blocked",
};
const independent = { ...owner, id: "second" };
const data = {
  cards: [owner, pet, independent],
  dependencies: [
    {
      taskId: pet.id,
      dependsOnTaskId: owner.id,
      boundRevision: null,
      dependencyType: "data",
    },
  ],
  operations: [],
  sources: [],
} as unknown as Conversation;
it("restores independent decisions without enabling blocked or reconciling cards", () => {
  expect(cardState(data, pet).canPreview).toBe(false);
  expect(cardState(data, independent).canPreview).toBe(true);
  expect(
    cardState(data, { ...owner, validation: { deferred: true } }).canPreview,
  ).toBe(false);
  expect(cardState(data, { ...owner, status: "reconciling" }).editable).toBe(
    false,
  );
  expect(
    cardState({ ...data, cards: [{ ...owner, status: "completed" }, pet] }, pet)
      .canPreview,
  ).toBe(true);
});
it("never guesses a voice target and rejects a stale target", () => {
  expect(correctionTarget(data.cards, null)).toEqual({});
  expect(correctionTarget(data.cards, owner)).toEqual({
    selectedId: owner.id,
    selectedStatus: "draft",
    selectedRevision: 1,
  });
  expect(() =>
    correctionTarget(data.cards, { ...owner, revision: 2 }),
  ).toThrow();
  expect(() =>
    correctionTarget(data.cards, { ...owner, status: "ready" }),
  ).toThrow();
});
it("requires a matching ready task and acknowledgement of duplicate results", () => {
  const preview = {
    until: Date.now() + 60000,
    ticket: { taskId: owner.id, revision: 1 },
    domain: { matches: [{}] },
  } as unknown as Preview;
  const ready = { ...owner, status: "ready" };
  expect(canConfirm(ready, { ...preview, until: Date.now() - 1 }, true)).toBe(
    false,
  );
  expect(canConfirm(ready, preview, true)).toBe(true);
  expect(canConfirm(ready, preview, false)).toBe(false);
  expect(canConfirm(owner, preview, true)).toBe(false);
  expect(canConfirm({ ...ready, id: pet.id }, preview, true)).toBe(false);
  expect(canConfirm({ ...ready, status: "reconciling" }, preview, true)).toBe(
    false,
  );
  expect(canConfirm({ ...ready, revision: 2 }, preview, true)).toBe(false);
});
it("reads replacement diffs from server evidence and rejects malformed targets", () => {
  const correction = {
    ...example.changes[0],
    action: "correct",
    target: owner,
    invalidated: [pet.id],
  };
  expect(
    changeSet.parse({ changes: [correction] }).changes[0]?.target?.id,
  ).toBe(owner.id);
  expect(
    changeSet.safeParse({ changes: [{ ...correction, target: 1 }] }).success,
  ).toBe(false);
});

it("uses the current task's messages and file extracts only", () => {
  const card = {
    ...owner,
    input: { evidence: [{ name: "Test", quote: "Result", file: 1, page: 1 }] },
  };
  const source = {
    taskId: card.id,
    taskRevision: card.revision,
    eventId: "current",
  };
  const message = {
    actorType: "user",
    eventType: "message.received",
    id: "current",
    content: "Keep ambiguity",
  };
  const conversation = {
    sources: [source, { ...source, taskRevision: 0, eventId: "old" }],
    timeline: [message, { ...message, id: "old", content: "Other patient" }],
  } as unknown as Conversation;
  expect(reviewContext(card, conversation)).toBe("Keep ambiguity\nResult");
});
