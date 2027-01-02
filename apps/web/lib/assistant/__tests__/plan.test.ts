import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import {
  replayCorrection,
  editableCards,
  reviewPlan,
  planFeedback,
  example as stored,
  bindVerifiedId,
  type ProposedPlan,
} from "../plan";
const event = { id: randomUUID(), text: "Find Sample", attachments: [] };
const first = {
  id: randomUUID(),
  kind: "patient.find",
  status: "draft",
  revision: 1,
};
const base = { ...stored.changes[0]!, evidence: [{ name: "name", line: 1 }] };
const example = { reply: "", changes: [base] } satisfies ProposedPlan;
const target = { ...base, action: "correct", target: 1 };
const file = { id: randomUUID(), mimeType: "application/pdf", ordinal: 1 };
it("cites the original message even when another upload finishes first", () => {
  const change = reviewPlan(example, event, [], []).changes[0]!;
  expect(change.sources[0]).toMatchObject({
    eventId: event.id,
    locator: { start: 0, end: 11 },
  });
  expect(() => reviewPlan(example, { ...event, text: "" }, [], [])).toThrow();
});
it("requires an explicit target and invalidates only affected pending descendants", () => {
  const diff = { reply: "", changes: [target] };
  const cards = [
    first,
    ...["a", "b", "c", "d"].map((id) => ({
      ...first,
      id,
      status: id === "b" ? "completed" : "ready",
    })),
  ];
  const edges = [
    { taskId: "a", dependsOnTaskId: first.id },
    { taskId: "b", dependsOnTaskId: first.id },
    { taskId: "c", dependsOnTaskId: "a" },
  ];
  expect(() => reviewPlan(diff, event, cards, edges)).toThrow();
  expect(
    reviewPlan(diff, event, cards, edges, first.id).changes[0]?.invalidated,
  ).toEqual(["a", "c"]);
});
it("does not combine two patients' documents or infer a replacement", () => {
  const late = {
    ...event,
    attachments: [file, { ...file, id: randomUUID(), ordinal: 2 }],
  };
  const evidence = [1, 2].map((n) => ({
    name: "name",
    quote: "Sample",
    file: n,
    page: 1,
  }));
  const proposal = (count: number) => ({
    reply: "",
    changes: [{ ...base, evidence: evidence.slice(0, count) }],
  });
  expect(() => reviewPlan(proposal(2), late, [], [])).toThrow();
  expect(() => reviewPlan(proposal(1), event, [], [])).toThrow();
  expect(reviewPlan(proposal(1), late, [], []).changes[0]).toMatchObject({
    identityReviewRequired: true,
    sources: [{ artifactId: file.id, locator: { page: 1 } }],
  });
});
it("requires a separate review for each file even without a text message", () => {
  const attachments = [file, { ...file, ordinal: 2, id: randomUUID() }];
  const upload = { ...event, text: "", attachments };
  const changes = attachments.map(({ordinal}) => ({
    ...base, kind: "document.attach", searchQueries: [],
    evidence: [{ name: "Document", file: ordinal, page: 1, quote: "Test" }],
    document: { title: "Test", sourceDate: "", findings: [], summary: "Report " + ordinal },
  }));
  const review = (items: unknown[]) => reviewPlan({ reply: "", changes: items }, upload, [], []);
  expect(review(changes).changes.map(c => c.sources[0]?.artifactId)).toEqual(attachments.map(a => a.id));
  expect(() => review(changes.slice(0, 1))).toThrow();
  expect(() => review([changes[0], changes[0]])).toThrow();
  expect(() => review([{ ...changes[0], kind: "patient.create" }, changes[1]])).toThrow();
});
it("uses only current completed IDs", () => {
  const task = { ...first, status: "completed" };
  const result = { patientId: randomUUID() };
  expect(() => bindVerifiedId("patientId", first, 1, result)).toThrow();
  expect(() => bindVerifiedId("patientId", task, 2, result)).toThrow();
  expect(bindVerifiedId("patientId", task, 1, result)).toBe(result.patientId);
});

it("resolves repeated utterances by position and rejects ambiguous or invalid references", () => {
  const turn = { ...event, text: "Sample.\n  Sample." };
  const cite = (line: unknown) =>
    reviewPlan(
      {
        reply: "",
        changes: [{ ...base, evidence: [{ ...base.evidence[0], line }] }],
      },
      turn,
      [],
      [],
    ).changes[0]!;
  expect(cite(2).sources[0]?.locator).toEqual({ start: 10, end: 17 });
  expect(cite(2).evidence[0]?.quote).toBe("Sample.");
  expect(() => cite(3)).toThrow();
  expect(() => cite("Sample")).toThrow();
});

it("sends only reviewed operation codes as feedback, without model or patient text", () => {
  const changes = [base, { ...base, kind: "soap.prepare" as const }];
  expect(planFeedback(changes, [false, true])).toEqual({
    rejected: [{ action: "add", kind: "patient.find" }],
    supported: [{ action: "add", kind: "soap.prepare" }],
  });
});

it("keeps original positions without presenting finished work as editable", () => {
  const start = { ...first, kind: "appointment.start" };
  expect(editableCards([
    { ...start, status: "completed" },
    { ...first, status: "rejected" },
    start,
  ])).toEqual([{ position: 3, kind: start.kind, status: "draft" }]);
});

it("limits group corrections to distinct selected editable drafts", () => {
  const cards = [first, {...first,id:randomUUID()}, {...first,id:randomUUID()}];
  const group = cards.slice(0,2).map(c=>c.id);
  const review = (second:unknown) => reviewPlan({reply:"",changes:[target,second]},event,cards,[],group);
  expect(review({...target,target:2}).changes).toHaveLength(2);
  expect(()=>review(target)).toThrow();
  expect(()=>review({...target,target:3})).toThrow();
  expect(()=>review(base)).toThrow();
  cards[1]!.status="completed";
  expect(()=>review({...target,target:2})).toThrow();
});

it("replays stored correction evidence only at its original transcript span", () => {
  const review = (change: unknown) =>
    reviewPlan({ reply: "", changes: [change] }, event, [first], [], first.id).changes[0]!;
  const stored = review(target);
  const replay = (text: string) => replayCorrection({ ...stored, target: 1 }, text);
  expect(review(replay(event.text))).toEqual(stored);
  expect(() => replay("Different text")).toThrow();
});
