import { PATIENT_SPECIES } from "@/lib/patients/species";
import { documentImportBaseSchema } from "./document-import";
import { sourceSentences } from "./clinical-context";
import { z } from "zod";
import { affectedTasks } from "./workspace";
import { ASSISTANT_FILES_MAX } from "./proposal";

export const kinds = [
  "client.find",
  "client.create",
  "client.update",
  "patient.find",
  "patient.create",
  "patient.update",
  "appointment.create",
  "appointment.start",
  "document.attach",
  "laboratory.import",
  "soap.prepare",
  "soap.update",
  "prescription.create",
] as const;
export const MAX_PLAN_CHANGES = 12;
const quoteLimit = 500;
const field = z
  .object({
    name: z.string().trim().min(1).max(80),
    quote: z.string().trim().min(1).max(quoteLimit),
    file: z.number().int().min(1).max(ASSISTANT_FILES_MAX).nullable(),
    page: z.number().int().positive().nullable(),
  })
  .strict();

export const visitDurations = [15, 30, 45, 60, 90, 120] as const;
const booking = z
  .object({
    date: z.string().date().optional(),
    durationMinutes: z.number().int().positive().optional(),
  })
  .strict();

const registration = z
  .object({
    firstName: z.string().max(100).optional(),
    lastName: z.string().max(100).optional(),
    phone: z.string().max(50).optional(),
    name: z.string().max(100).optional(),
    species: z.enum(PATIENT_SPECIES).optional(),
    breed: z.string().max(100).optional(),
  })
  .strict();

const documentDraft = documentImportBaseSchema
  .pick({ title: true, sourceDate: true, findings: true })
  .extend({ summary: documentImportBaseSchema.shape.summary.unwrap().min(1) });

function planContract<T extends z.ZodType>(source: T) {
  return z
    .object({
      reply: z.string().max(4000),
      changes: z
        .array(
          z
            .object({
              action: z.enum(["add", "correct", "withdraw"]),
              target: z.number().int().positive().nullable(),
              kind: z.enum(kinds),
              title: z.string().trim().min(1).max(255),
              // Search variants come from the model so records stored in a
              // different language can be found without backend heuristics.
              searchQueries: z
                .array(z.string().trim().min(2).max(128))
                .max(8)
                .default([])
                .describe(
                  "For name searches include the original name and its conventional Latin spelling as separate queries when different.",
                ),
              registration: registration.nullish(),
              booking: booking.nullish(),
              document: documentDraft.nullish(),
              evidence: z.array(source).min(1).max(40),
              uncertainty: z.array(z.string().max(256)).max(12),
            })
            .strict(),
        )
        .max(MAX_PLAN_CHANGES),
    })
    .strict();
}
export const planSchema = planContract(field);
export const taskInput = planSchema.shape.changes.element
  .pick({
    evidence: true,
    searchQueries: true,
    registration: true,
    document: true,
    booking: true,
  })
  .strip();

// Keep the stored evidence shape stable. Model references are pointers, never free text.
const lineSource = field
  .pick({ name: true })
  .extend({ line: z.number().int().positive() });
const fileSource = field.extend({ file: field.shape.file.unwrap() });
export const proposedPlanSchema = planContract(
  z.union([lineSource, fileSource]),
);

export type ProposedPlan = z.infer<typeof proposedPlanSchema>;
type Decision = Pick<ProposedPlan["changes"][number], "action" | "kind">;
export function planFeedback(
  changes: readonly Decision[],
  supported: readonly boolean[],
) {
  const review: { supported: Decision[]; rejected: Decision[] } = {
    supported: [],
    rejected: [],
  };
  changes.forEach(({ action, kind }, index) => {
    const group = supported[index] ? review.supported : review.rejected;
    group.push({ action, kind });
  });
  return review;
}

export type Plan = z.infer<typeof planSchema>;
export const example = {
  reply: "Review the patient's name.",
  changes: [
    {
      action: "add",
      target: null,
      kind: "patient.find",
      title: "Find patient",
      searchQueries: ["Sample"],
      evidence: [
        { name: "name", quote: "Find Sample", file: null, page: null },
      ],
      uncertainty: [],
    },
  ],
} satisfies Plan;

export type Card = {
  id: string;
  kind: string;
  revision: number;
  status: string;
};
type Source = { id: string; ordinal: number; mimeType: string };
type Edge = { taskId: string; dependsOnTaskId: string };
const editable = new Set([
  "draft",
  "blocked",
  "needs_input",
  "ready",
  "approved",
  "failed",
]);

// Preserve UI positions for corrections even when earlier tasks are closed.
export function editableCards(cards: readonly Card[]) {
  return cards.flatMap(({ kind, status }, index) =>
    editable.has(status) ? [{ position: index + 1, kind, status }] : [],
  );
}

export function transcriptLines(text: string) {
  const lines: { start: number; text: string }[] = [];
  let cursor = 0;
  for (let rest of sourceSentences(text)) {
    let start = text.indexOf(rest, cursor);
    cursor = start + rest.length;
    while (rest) {
      const boundary =
        rest.length > quoteLimit ? rest.lastIndexOf(" ", quoteLimit) : -1;
      const chunk = rest.slice(0, boundary > 0 ? boundary : quoteLimit);
      lines.push({ text: chunk, start });
      const tail = rest.slice(chunk.length).trimStart();
      start += rest.length - tail.length;
      rest = tail;
    }
  }
  return lines;
}

export class TranscriptEvidenceError extends Error {}

// Stored evidence contains resolved quotations. Reconstruct the model's line
// references by their exact source spans before rechecking the proposal.
export function replayCorrection(raw: unknown, text: string) {
  const change = planSchema.shape.changes.element
    .strip()
    .extend({
      sources: z.array(z.object({ locator: z.unknown() })),
    })
    .parse(raw);
  const { sources, evidence, ...rest } = change;
  const lines = transcriptLines(text);
  return {
    ...rest,
    target: 1,
    evidence: evidence.map((entry, i) => {
      if (entry.file !== null) return entry;
      const { start, end } = z
        .object({ start: z.number(), end: z.number() })
        .parse(sources[i]?.locator);
      const index = lines.findIndex(
        (line) =>
          line.start === start &&
          line.start + line.text.length === end &&
          line.text === entry.quote,
      );
      if (index < 0)
        throw new TranscriptEvidenceError("Stale transcript evidence");
      return { name: entry.name, line: index + 1 };
    }),
  };
}

// Only a user-selected target can be amended. Provider ordinals are hints.
export function reviewPlan(
  raw: unknown,
  message: { id: string; text: string; attachments: Source[] },
  cards: Card[],
  edges: Edge[],
  selectedId?: string | readonly string[],
) {
  const plan = proposedPlanSchema.parse(raw);
  if (
    plan.changes.some(
      (change) =>
        (change.kind === "client.find" || change.kind === "patient.find") &&
        change.action !== "withdraw" &&
        change.searchQueries.length === 0,
    )
  ) {
    throw new TranscriptEvidenceError(
      "Lookup tasks must include model-provided search queries.",
    );
  }
  const lines = transcriptLines(message.text);
  const touched = new Set<string>();
  const changes = plan.changes.map((change) => {
    const target =
      change.target === null ? undefined : cards[change.target - 1];
    if (change.action === "add") {
      if (Array.isArray(selectedId) || change.target !== null)
        throw new TranscriptEvidenceError("Unexpected target");
    } else {
      if (
        !target ||
        !(typeof selectedId === "string"
          ? target.id === selectedId
          : selectedId?.includes(target.id)) ||
        target.kind !== change.kind ||
        !editable.has(target.status) ||
        touched.has(target.id)
      )
        throw new TranscriptEvidenceError("Select a single editable task");
      touched.add(target.id);
    }
    const evidence: z.infer<typeof field>[] = [];
    const sources = change.evidence.map((source) => {
      if ("line" in source) {
        const line = lines[source.line - 1];
        if (!line)
          throw new TranscriptEvidenceError("Missing transcript evidence");
        const { start, text } = line;
        evidence.push({
          name: source.name,
          quote: text,
          file: null,
          page: null,
        });
        return {
          eventId: message.id,
          artifactId: null,
          fieldPath: source.name,
          locator: { start, end: start + text.length },
        };
      }
      const artifact = message.attachments.find(
        (item) => item.ordinal === source.file,
      );
      if (
        !artifact ||
        (artifact.mimeType === "application/pdf" && source.page === null)
      )
        throw new TranscriptEvidenceError("Missing file evidence");
      evidence.push(source);
      return {
        eventId: message.id,
        artifactId: artifact.id,
        fieldPath: source.name,
        locator: { page: source.page },
      };
    });
    const files = new Set(
      sources.flatMap((s) => (s.artifactId ? [s.artifactId] : [])),
    );
    if (files.size > 1)
      throw new TranscriptEvidenceError("Separate document identities");
    if (change.action !== "add" && !sources.some((s) => !s.artifactId))
      throw new TranscriptEvidenceError("Correction needs a user instruction");
    const descendants = target ? affectedTasks(target.id, edges) : [];
    const invalidated = cards
      .filter((c) => editable.has(c.status) && descendants.includes(c.id))
      .map((c) => c.id);
    return {
      ...change,
      evidence,
      target: target ?? null,
      sources,
      invalidated,
      identityReviewRequired: message.attachments.length > 1 || files.size > 0,
    };
  });
  if (!message.text.trim() && message.attachments.length) {
    const reviewed = new Set(
      changes.map((change) => change.sources[0]?.artifactId),
    );
    if (
      changes.length !== message.attachments.length ||
      message.attachments.some((file) => !reviewed.has(file.id)) ||
      changes.some(
        (c) =>
          c.action !== "add" ||
          !c.document ||
          (c.kind !== "laboratory.import" && c.kind !== "document.attach"),
      )
    )
      throw new TranscriptEvidenceError(
        "Review each uploaded document exactly once",
      );
  }
  return { reply: plan.reply, changes };
}

const outputTypes = {
  clientId: "client",
  patientId: "patient",
  appointmentId: "appointment",
} as const;
export type Slot = keyof typeof outputTypes;
export function bindVerifiedId(
  slot: Slot,
  task: Card,
  revision: number,
  verifiedResult: unknown,
) {
  if (task.status !== "completed" || task.revision !== revision)
    throw Error("Dependency unavailable");
  const result = z.record(z.string(), z.unknown()).parse(verifiedResult);
  return z.string().uuid().parse(result[slot]);
}
