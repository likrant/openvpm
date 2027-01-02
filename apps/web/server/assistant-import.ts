import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, sql, inArray, isNotNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  files,
  assistantDocumentDrafts as drafts,
  assistantOperations as ops,
  assistantTasks,
  assistantTaskSources as sources,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import {
  documentImportBaseSchema,
  hasDocumentValues,
} from "@/lib/assistant/document-import";
import type { ImportCommand } from "@/lib/assistant/import-command";
import { readPrimaryObject } from "@/lib/s3";
import { ASSISTANT_FILE_MAX } from "@/lib/assistant/proposal";
import {
  putAndVerifyManagedUpload,
  finalizeManagedUploadManifest,
  queueManagedUploadReplication,
} from "@/lib/managed-file-upload";
import { publishedReports, reportInfo } from "./assistant-reports";
import {
  signature,
  reserveOriginal,
  writeReviewedChart,
} from "./routers/assistant-chart";
import { readArtifact } from "./assistant-artifacts";

type Task = typeof assistantTasks.$inferSelect;
function conflict(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message: "Review the document again.",
  });
}
const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
export async function verifyOriginal(
  key: string,
  size: number | null,
  hash: string | null,
) {
  if (!key || !size || size > ASSISTANT_FILE_MAX || !hash) return false;
  const read = await readPrimaryObject(key, { maxBytes: ASSISTANT_FILE_MAX });
  return (
    read.status === "available" &&
    read.body.length === size &&
    digest(read.body) === hash
  );
}
export async function inspectImport(
  db: Database,
  task: Task,
  c: ImportCommand,
  rows: (typeof sources.$inferSelect)[],
  uploadKey?: string,
) {
  const { practiceId, createdBy, threadId } = task;
  const { plan, use } = c;
  const linked = rows.filter((s) => s.artifactId);
  const id = linked[0]?.artifactId ?? undefined;
  if (
    rows.some(
      (s) =>
        s.practiceId !== practiceId ||
        s.fileId ||
        (s.artifactId &&
          (s.artifactId !== id ||
            !["undecided", use.disposition].includes(s.disposition ?? ""))),
    )
  )
    conflict();
  if (use.disposition !== "reference" && use.artifactId !== id) conflict();
  const staged = id
    ? await readArtifact(
        { db, practiceId, user: { id: createdBy } },
        threadId,
        id,
      )
    : undefined;
  const original = staged
    ? {
        size: staged.body.length,
        sha256: digest(staged.body),
        mimeType: staged.mimeType,
      }
    : undefined;
  const reviewed = documentImportBaseSchema.parse({
    ...plan,
    original: use.disposition === "attach" ? original : undefined,
  });
  let reference;
  if (use.disposition === "reference") {
    const [file] = await db
      .select({
        id: files.id,
        name: files.fileName,
        key: files.fileKey,
        hash: files.checksumSha256,
        visit: files.appointmentId,
        size: files.fileSizeBytes,
      })
      .from(files)
      .where(
        and(
          eq(files.practiceId, practiceId),
          eq(files.patientId, plan.patientId),
          eq(files.id, use.fileId),
          eq(files.storageStatus, "available"),
          isNull(files.deletedAt),
          inArray(files.category, ["documents", "lab-results"]),
        ),
      )
      .for("share");
    if (
      !file ||
      !file.hash ||
      !file.key ||
      !file.size ||
      file.size > ASSISTANT_FILE_MAX ||
      (plan.appointmentId && file.visit && file.visit !== plan.appointmentId) ||
      (original && original.sha256 !== file.hash)
    )
      conflict();
    if (!(await verifyOriginal(file.key, file.size, file.hash))) conflict();
    reference = { id: file.id, name: file.name, hash: file.hash };
  }
  if (use.disposition === "attach") {
    if (!original || !uploadKey) conflict();
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${practiceId + original.sha256},0))`,
    );
    const [same] = await db
      .select({ id: files.id })
      .from(files)
      .where(
        and(
          eq(files.practiceId, practiceId),
          eq(files.checksumSha256, original.sha256),
          isNull(files.deletedAt),
          sql`${files.idempotencyKey} is distinct from ${uploadKey}`,
        ),
      )
      .limit(1);
    if (same) conflict();
  }
  let repeat = false;
  if (hasDocumentValues(plan)) {
    const sig = signature(plan);
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${practiceId + plan.patientId + sig},0))`,
    );
    const [legacy] = await db
      .select({ id: drafts.id })
      .from(drafts)
      .where(
        and(
          eq(drafts.practiceId, practiceId),
          eq(drafts.status, "completed"),
          sql`${drafts.result}->>'patientId' = ${plan.patientId} and ${drafts.result}->>'signature' = ${sig}`,
        ),
      )
      .limit(1);
    repeat =
      !!legacy ||
      !!(await publishedReports(db, practiceId, plan.patientId, undefined, sig))
        .length;
  }
  return {
    reviewed,
    body: staged?.body,
    summary: { reference, repeat, original, uploadKey },
  };
}

export async function commitImport(
  ctx: Parameters<typeof writeReviewedChart>[0] & import("./trpc").TRPCContext,
  task: Task,
  op: typeof ops.$inferSelect,
  c: ImportCommand,
  checked: Awaited<ReturnType<typeof inspectImport>>,
) {
  const { db } = ctx;
  const { practiceId, threadId, createdBy } = task;
  const {
    reviewed: plan,
    body,
    summary: { uploadKey },
  } = checked;
  let fileId = c.use.disposition === "reference" ? c.use.fileId : null;
  if (c.use.disposition === "attach") {
    if (!uploadKey || !body) conflict();
    const reservation = await reserveOriginal(
      db,
      practiceId,
      createdBy,
      uploadKey,
      plan,
    );
    if (reservation.created || reservation.storageStatus !== "pending_upload")
      conflict();
    const put = await putAndVerifyManagedUpload({ reservation, body });
    if (
      put.status !== "verified" ||
      !(await finalizeManagedUploadManifest(db, reservation, put.evidence))
    )
      conflict();
    ctx.postCommitEffect?.(async () => {
      await queueManagedUploadReplication(reservation, put.evidence);
    });
    fileId = reservation.id;
    await db.insert(ops).values({
      practiceId,
      threadId,
      taskId: task.id,
      taskRevision: task.revision,
      operationType: "document.upload",
      sequence: 2,
      idempotencyKey: uploadKey,
      requestHash: op.requestHash,
      executedBy: createdBy,
      entityType: "file",
      entityId: fileId,
      status: "completed",
      attemptCount: 1,
      startedAt: op.startedAt,
      completedAt: new Date(),
      result: { fileId },
    });
  }
  if (body || fileId) {
    const updated = await db
      .update(sources)
      .set({ fileId, disposition: c.use.disposition })
      .where(
        and(
          eq(sources.practiceId, practiceId),
          eq(sources.threadId, threadId),
          eq(sources.taskId, task.id),
          eq(sources.taskRevision, task.revision),
          body ? isNotNull(sources.artifactId) : isNull(sources.artifactId),
        ),
      )
      .returning({ id: sources.id });
    if (!updated.length) conflict();
  }
  const { note, createdIds } = await writeReviewedChart(
    ctx,
    plan,
    op.idempotencyKey,
    plan.findings.map(() => randomUUID()),
  );
  return chartReceipt(plan, note.id, createdIds, fileId);
}
export function chartReceipt(
  plan: ImportCommand["plan"],
  noteId: string,
  createdIds: string[],
  fileId: string | null,
) {
  const result = reportInfo.parse({
    noteId,
    labIds: createdIds,
    fileId,
    patientId: plan.patientId,
    appointmentId: plan.appointmentId ?? null,
    title: plan.title,
    sourceDate: plan.sourceDate,
    summary: plan.summary,
    signature: signature(plan),
    references: plan.findings
      .filter((f) => f.value)
      .map(({ label, reference }) => ({ label, reference })),
  });
  return { entityType: "chart_note", entityId: noteId, result };
}
