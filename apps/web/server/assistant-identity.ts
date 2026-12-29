import { clinicalKind } from "@/lib/assistant/clinical";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  assistantTasks as tasks,
  assistantThreads as threads,
  assistantTaskDependencies as edges,
  assistantTaskSources as sources,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { z } from "zod";
import { stale } from "./assistant-action-handlers";

const identity = z
  .object({
    clientId: z.string().uuid(),
    patientId: z.string().uuid().optional(),
    appointmentId: z.string().uuid().optional(),
  })
  .strict();
type Task = typeof tasks.$inferSelect;

// Only called under lockedThread after verification of the native receipt.
// Defaults are hints for later reviews. Never rewrite another independent card.
export async function publishIdentity(
  db: Database,
  parent: Task,
  result: unknown,
) {
  const ids = identity.parse(result);
  if (ids.appointmentId && !ids.patientId) stale();
  const sameOwner = sql`${threads.clientId} = ${ids.clientId}`;
  await db
    .update(threads)
    .set({
      clientId: ids.clientId,
      patientId:
        ids.patientId ??
        sql`case when ${sameOwner} then ${threads.patientId} end`,
      appointmentId:
        ids.appointmentId ??
        sql`case when ${sameOwner} and (${ids.patientId ?? null}::uuid is null or ${threads.patientId} = ${ids.patientId ?? null}::uuid) then ${threads.appointmentId} end`,
    })
    .where(
      and(
        eq(threads.id, parent.threadId),
        eq(threads.practiceId, parent.practiceId),
      ),
    );
  const links = await db
    .select({ edge: edges, child: tasks })
    .from(edges)
    .innerJoin(tasks, eq(tasks.id, edges.taskId))
    .where(
      and(
        eq(edges.threadId, parent.threadId),
        eq(edges.practiceId, parent.practiceId),
        eq(edges.dependsOnTaskId, parent.id),
        eq(edges.dependencyType, "data"),
        inArray(tasks.status, ["draft", "blocked", "needs_input", "ready"]),
      ),
    );
  for (const { edge, child } of links) {
    const slot = z
      .enum(["clientId", "patientId", "appointmentId"])
      .parse(edge.inputKey);
    if (
      slot !== edge.outputKey ||
      !ids[slot] ||
      (edge.boundRevision !== null && edge.boundRevision !== parent.revision)
    )
      stale();
    if (
      (child.clientId && child.clientId !== ids.clientId) ||
      (slot !== "clientId" &&
        child.patientId &&
        child.patientId !== ids.patientId) ||
      (slot === "appointmentId" &&
        child.appointmentId &&
        child.appointmentId !== ids.appointmentId)
    )
      stale();
    await db
      .update(edges)
      .set({ boundRevision: parent.revision })
      .where(
        and(
          eq(edges.taskId, child.id),
          eq(edges.dependsOnTaskId, parent.id),
          eq(edges.inputKey, slot),
        ),
      );
    const validation = z
      .object({ missing: z.array(z.string()).optional() })
      .passthrough()
      .parse(child.validation ?? {});
    const missing = validation.missing?.filter((key) => key !== slot) ?? [];
    await db
      .update(tasks)
      .set({
        clientId: ids.clientId,
        ...(slot !== "clientId" ? { patientId: ids.patientId } : {}),
        ...(slot === "appointmentId"
          ? { appointmentId: ids.appointmentId }
          : {}),
        expectedVersion: null,
        validation: { ...validation, missing },
        status: missing.length ? "blocked" : "needs_input",
        updatedAt: new Date(),
      })
      .where(and(eq(tasks.id, child.id), eq(tasks.revision, child.revision)));
  }
  // Registration and clinical drafting use paper evidence for extraction only. Other tasks may
  // independently retain an original through their own source rows.
  if (
    clinicalKind(parent.kind) ||
    parent.kind.startsWith("client.") ||
    parent.kind.startsWith("patient.")
  ) {
    await db
      .update(sources)
      .set({ disposition: "extract_only" })
      .where(
        and(
          eq(sources.taskId, parent.id),
          eq(sources.taskRevision, parent.revision),
          eq(sources.disposition, "undecided"),
        ),
      );
  }
  return ids;
}
