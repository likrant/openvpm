import { isClinical } from "@/lib/assistant/clinical";
import { inspectClinical } from "../assistant-clinical";
import { isImport } from "@/lib/assistant/import-command";
import { inspectImport } from "../assistant-import";
import { createHash } from "node:crypto";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  assistantTasks as tasks,
  assistantTaskSources as sources,
  assistantEvents as events,
  assistantTaskDependencies as edges,
  assistantArtifacts as files,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { dependencyInputs } from "../assistant-plan-graph";
import type { TRPCContext } from "../trpc";
import {
  inspectAction,
  stale,
  type Command,
} from "../assistant-action-handlers";
import { type Task, type User } from "./assistant-tickets";

export async function inspect(
  db: Database,
  task: Task,
  c: Command,
  user: User,
  key: string,
  session: TRPCContext["session"],
  uploadKey?: string,
) {
  if (
    c.kind !== task.kind ||
    z.object({ deferred: z.boolean().optional() }).parse(task.validation ?? {})
      .deferred ||
    !task.expiresAt ||
    task.expiresAt <= new Date() ||
    !["draft", "needs_input", "blocked", "ready"].includes(task.status)
  )
    stale();
  const evidence = await db
    .select({
      source: sources,
      expiry: events.expiresAt,
      text: events.content,
      payload: events.payload,
    })
    .from(sources)
    .innerJoin(events, eq(events.id, sources.eventId))
    .where(
      and(
        eq(sources.threadId, task.threadId),
        eq(sources.taskId, task.id),
        eq(sources.taskRevision, task.revision),
        eq(events.threadId, task.threadId),
      ),
    )
    .orderBy(sources.id)
    .for("share");
  if (
    !evidence.length ||
    evidence.some((e) => !e.expiry || e.expiry <= new Date())
  )
    stale();
  const ids = [
    ...new Set(
      evidence.flatMap(({ source }) =>
        source.artifactId ? [source.artifactId] : [],
      ),
    ),
  ];
  const attachments = ids.length
    ? await db
        .select({
          id: files.id,
          eventId: files.eventId,
          version: files.objectVersionId,
          checksum: files.checksumSha256,
          verified: files.verifiedAt,
          expires: files.expiresAt,
        })
        .from(files)
        .where(
          and(
            eq(files.threadId, task.threadId),
            eq(files.uploadedBy, user.id),
            inArray(files.id, ids),
            eq(files.storageStatus, "available"),
            gt(files.expiresAt, new Date()),
          ),
        )
        .orderBy(files.id)
        .for("update")
    : [];
  if (attachments.length !== ids.length) stale();
  for (const { source } of evidence)
    if (
      source.artifactId &&
      !attachments.some(
        (a) =>
          a.id === source.artifactId &&
          a.eventId === source.eventId &&
          a.verified &&
          a.checksum,
      )
    )
      stale();
  const dependencies = await db
    .select({
      edge: edges,
      revision: tasks.revision,
      status: tasks.status,
      output: tasks.output,
    })
    .from(edges)
    .innerJoin(tasks, eq(tasks.id, edges.dependsOnTaskId))
    .where(and(eq(edges.threadId, task.threadId), eq(edges.taskId, task.id)))
    .orderBy(edges.dependsOnTaskId, edges.inputKey);
  for (const d of dependencies) {
    if (d.edge.dependencyType === "optional") continue;
    if (
      d.status !== "completed" ||
      (d.edge.boundRevision !== null && d.edge.boundRevision !== d.revision)
    )
      stale();
    if (d.edge.boundRevision === null) {
      await db
        .update(edges)
        .set({ boundRevision: d.revision })
        .where(
          and(
            eq(edges.taskId, task.id),
            eq(edges.dependsOnTaskId, d.edge.dependsOnTaskId),
            d.edge.inputKey
              ? eq(edges.inputKey, d.edge.inputKey)
              : isNull(edges.inputKey),
          ),
        );
      d.edge.boundRevision = d.revision;
    }
  }
  const inputs = await dependencyInputs(db, task);
  if (task.clientId && inputs.clientId && task.clientId !== inputs.clientId)
    stale();
  const domain = await inspectAction(
    db,
    task.practiceId,
    c,
    session,
    inputs.clientId,
  );
  if (inputs.patientId && domain.selected?.id !== inputs.patientId) stale();
  if (inputs.appointmentId && domain.visit?.id !== inputs.appointmentId)
    stale();
  if (task.appointmentId && domain.visit?.id !== task.appointmentId) stale();
  if (task.clientId && domain.owner?.id !== task.clientId) stale();
  if (task.patientId && domain.selected?.id !== task.patientId) stale();
  const document = isImport(c)
    ? await inspectImport(
        db,
        task,
        c,
        evidence.map((e) => e.source),
        uploadKey,
      )
    : undefined;
  const clinical = isClinical(c)
    ? await inspectClinical({ db, session }, task.practiceId, c)
    : undefined;
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        key,
        reviewer: user.id,
        role: user.role,
        scope: task.practiceId,
        id: task.id,
        revision: task.revision,
        kind: task.kind,
        input: task.input,
        validation: task.validation,
        client: task.clientId,
        patient: task.patientId,
        appointment: task.appointmentId,
        c,
        evidence,
        attachments,
        clinical,
        document: document?.summary,
        dependencies,
        domain,
      }),
    )
    .digest("hex");
  return { domain, hash, document, clinical };
}
