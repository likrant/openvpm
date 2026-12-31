import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { retireReview } from "@/lib/assistant/retention";
import type { Database } from "@openpims/db/client";
import {
  assistantTasks as tasks,
  assistantTaskDependencies as edges,
  assistantTaskSources as sources,
  assistantArtifacts as artifacts,
  assistantEvents as events,
  assistantThreads as threads,
} from "@openpims/db";
import {
  affectedTasks,
  changeReview,
  taskVersion,
} from "@/lib/assistant/workspace";
import {
  planSchema,
  reviewPlan,
  bindVerifiedId,
  type Slot,
} from "@/lib/assistant/plan";

type Thread = typeof threads.$inferSelect;
type Task = typeof tasks.$inferSelect;

const produces: Record<string, Slot[]> = {
  "client.find": ["clientId"],
  "client.create": ["clientId"],
  "patient.find": ["patientId"],
  "patient.create": ["patientId"],
  "appointment.create": ["appointmentId"],
  "appointment.start": ["appointmentId"],
};
const needs: Record<string, Slot[]> = {
  "patient.find": ["clientId"],
  "client.update": ["clientId"],
  "patient.create": ["clientId"],
  "patient.update": ["patientId"],
  "appointment.create": ["patientId"],
  "appointment.start": ["patientId", "appointmentId"],
  "laboratory.import": ["patientId"],
  "document.attach": ["patientId"],
  "soap.prepare": ["patientId", "appointmentId"],
  "soap.update": ["patientId", "appointmentId"],
  "prescription.create": ["patientId", "appointmentId"],
};

// Only bind unambiguous predecessors. A selected record must still be revalidated at execution.
export async function connectTasks(db: Database, t: Thread, added: string[]) {
  const cards = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.threadId, t.id), eq(tasks.practiceId, t.practiceId)));
  for (const task of cards.filter((c) => added.includes(c.id))) {
    const missing: Slot[] = [];
    for (const slot of needs[task.kind] ?? []) {
      // An existing patient selection is independent unless the clinician
      // switches a previously owner-bound registration to an existing record.
      if (task[slot] || task.kind === "patient.find") continue;
      const matches = cards.filter(
        (c) =>
          added.includes(c.id) &&
          c.id !== task.id &&
          produces[c.kind]?.includes(slot) &&
          !["expired", "rejected", "superseded"].includes(c.status) &&
          (!c.expiresAt || c.expiresAt > new Date()),
      );
      if (matches.length !== 1) {
        missing.push(slot);
        continue;
      }
      const previous = matches[0]!;
      if (previous.status !== "completed") missing.push(slot);
      await db.insert(edges).values({
        practiceId: t.practiceId,
        threadId: t.id,
        taskId: task.id,
        dependsOnTaskId: previous.id,
        dependencyType: "data",
        inputKey: slot,
        outputKey: slot,
        boundRevision:
          previous.status === "completed" ? previous.revision : null,
      });
    }
    if (missing.length)
      await db
        .update(tasks)
        .set({
          status: "blocked",
          validation: {
            ...z.record(z.string(), z.unknown()).parse(task.validation),
            missing,
          },
        })
        .where(eq(tasks.id, task.id));
  }
}

// Read verified completion outputs under the same thread lock as preview or confirmation.
export async function dependencyInputs(db: Database, task: Task) {
  const rows = await db
    .select({ edge: edges, parent: tasks })
    .from(edges)
    .innerJoin(tasks, eq(tasks.id, edges.dependsOnTaskId))
    .where(
      and(
        eq(edges.practiceId, task.practiceId),
        eq(edges.threadId, task.threadId),
        eq(edges.taskId, task.id),
      ),
    );
  const inputs: Partial<Record<Slot, string>> = {};
  for (const { edge, parent } of rows) {
    if (edge.dependencyType !== "data") continue;
    const slot = z
      .enum(["clientId", "patientId", "appointmentId"])
      .parse(edge.inputKey);
    if (
      !produces[parent.kind]?.includes(slot) ||
      !needs[task.kind]?.includes(slot) ||
      slot !== edge.outputKey
    )
      throw Error("Invalid binding");
    inputs[slot] = bindVerifiedId(
      slot,
      parent,
      edge.boundRevision ?? parent.revision,
      parent.output,
    );
  }
  return inputs;
}

export async function applyPlanChange(
  db: Database,
  t: Thread,
  proposalId: string,
  index: number,
  revision: number,
) {
  if (t.revision !== revision) throw Error("Reload tasks");
  const [proposal] = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.threadId, t.id),
        eq(events.id, proposalId),
        eq(events.eventType, "plan.proposed"),
        gt(events.expiresAt, new Date()),
      ),
    );
  if (!proposal?.parentEventId) throw Error("Missing proposal");
  const parentId = proposal.parentEventId;
  const [event] = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.id, parentId),
        eq(events.threadId, t.id),
        eq(events.actorId, t.createdBy),
        gt(events.expiresAt, new Date()),
      ),
    );
  if (!event) throw Error("Missing message");
  const data = z
    .object({
      changes: z.array(
        z
          .object({
            target: z
              .object({ id: z.string().uuid(), revision: z.number() })
              .nullable(),
          })
          .passthrough(),
      ),
    })
    .parse(proposal.payload);
  const raw = data.changes[index];
  if (!raw?.target) throw Error("Select an amendment");
  const cards = await db.select().from(tasks).where(eq(tasks.threadId, t.id));
  const target = cards.find((c) => c.id === raw.target!.id);
  if (
    !target ||
    target.revision !== raw.target.revision ||
    (target.expiresAt && target.expiresAt <= new Date())
  )
    throw Error("Stale amendment");
  const attachments = await db
    .select()
    .from(artifacts)
    .where(
      and(
        eq(artifacts.eventId, event.id),
        eq(artifacts.threadId, t.id),
        eq(artifacts.storageStatus, "available"),
        gt(artifacts.expiresAt, new Date()),
      ),
    );
  const links = await db.select().from(edges).where(eq(edges.threadId, t.id));
  const change = planSchema.shape.changes.element
    .strip()
    .parse({ ...raw, target: 1 });
  const checked = reviewPlan(
    { reply: "", changes: [change] },
    { id: event.id, text: event.content ?? "", attachments },
    [target, ...cards.filter((c) => c.id !== target.id)],
    links,
    target.id,
  ).changes[0]!;
  const affected = affectedTasks(target.id, links);
  const preview = z.object({ invalidated: z.array(z.string()) }).parse(raw);
  if (
    JSON.stringify([...checked.invalidated].sort()) !==
    JSON.stringify([...preview.invalidated].sort())
  )
    throw Error("Review changed dependencies");
  return reviseCards(db, t, cards, target, affected, checked.action, checked);
}

export async function decideTask(
  db: Database,
  t: Thread,
  input: {
    taskId: string;
    revision: number;
    status: string;
    threadRevision: number;
    decision: "withdraw" | "defer" | "resume" | "switchRegistration";
  },
) {
  const cards = await db.select().from(tasks).where(eq(tasks.threadId, t.id));
  const target = cards.find((c) => c.id === input.taskId);
  if (
    !target ||
    target.createdBy !== t.createdBy ||
    target.revision !== input.revision ||
    target.status !== input.status ||
    ![
      "draft",
      "blocked",
      "needs_input",
      "ready",
      "approved",
      "failed",
    ].includes(target.status) ||
    t.revision !== input.threadRevision ||
    !target.expiresAt ||
    target.expiresAt <= new Date()
  )
    throw Error("Stale review");
  if (
    input.decision === "switchRegistration" &&
    ![
      "client.find",
      "client.create",
      "patient.find",
      "patient.create",
    ].includes(target.kind)
  )
    throw Error("Not a registration");
  const links = await db.select().from(edges).where(eq(edges.threadId, t.id));
  return reviseCards(
    db,
    t,
    cards,
    target,
    affectedTasks(target.id, links),
    input.decision,
  );
}

async function reviseCards(
  db: Database,
  t: Thread,
  cards: Task[],
  target: Task,
  affected: string[],
  action: string,
  checked?: ReturnType<typeof reviewPlan>["changes"][number],
) {
  for (const card of cards) {
    if (card.id !== target.id && !affected.includes(card.id)) continue;
    if (
      ["completed", "rejected", "expired", "superseded"].includes(card.status)
    )
      continue;
    const direct = card.id === target.id;
    await retireReview(db, t.practiceId, card.expectedVersion);
    const delta = changeReview(
      taskVersion.parse({ revision: card.revision, status: card.status }),
      direct ? (action === "withdraw" ? "reject" : "edit") : "invalidate",
    );
    const replace = direct && action === "correct" && checked;
    const [saved] = await db
      .update(tasks)
      .set({
        ...delta,
        ...(direct && action === "switchRegistration"
          ? {
              kind: card.kind.endsWith(".create")
                ? card.kind.replace(".create", ".find")
                : card.kind.replace(".find", ".create"),
            }
          : {}),
        validation: {
          ...z.record(z.string(), z.unknown()).parse(card.validation ?? {}),
          ...(direct ? { deferred: action === "defer" } : {}),
        },
        updatedAt: new Date(),
        ...(replace
          ? {
              status:
                replace.identityReviewRequired || replace.uncertainty.length
                  ? "needs_input"
                  : "draft",
              title: replace.title,
              input: { evidence: replace.evidence, searchQueries: replace.searchQueries },
              validation: {
                uncertainty: replace.uncertainty,
                identityReviewRequired: replace.identityReviewRequired,
              },
            }
          : {}),
      })
      .where(
        and(
          eq(tasks.id, card.id),
          eq(tasks.revision, card.revision),
          eq(tasks.status, card.status),
        ),
      )
      .returning({ id: tasks.id });
    if (!saved) throw Error("Stale review");
    if (replace)
      await db.insert(sources).values(
        replace.sources.map((s) => ({
          ...s,
          practiceId: t.practiceId,
          threadId: t.id,
          taskId: card.id,
          taskRevision: delta.revision,
          sourceRole: "correction",
          disposition: s.artifactId ? "undecided" : null,
        })),
      );
    else {
      const prior = await db
        .select()
        .from(sources)
        .where(
          and(
            eq(sources.taskId, card.id),
            eq(sources.taskRevision, card.revision),
          ),
        );
      for (const { id, createdAt, ...source } of prior)
        await db
          .insert(sources)
          .values({ ...source, taskRevision: delta.revision });
    }
  }
  const [savedThread] = await db
    .update(threads)
    .set({ revision: sql`${threads.revision}+1`, updatedAt: new Date() })
    .where(eq(threads.id, t.id))
    .returning({ revision: threads.revision });
  return {
    revision: savedThread!.revision,
    taskRevision: target.revision + 1,
    taskId: target.id,
    action,
  };
}
