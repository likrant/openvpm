import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  assistantArtifacts as files,
  assistantEvents as events,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import {
  ASSISTANT_FILE_MAX,
  ASSISTANT_FILES_MAX,
  ASSISTANT_FILE_TYPES,
} from "@/lib/assistant/proposal";
import { readPrimaryObject, uploadManagedFile, deleteFile } from "@/lib/s3";
import { uploadBytesMatchMimeType } from "@/lib/upload-security";
import { lockedThread } from "./assistant-workspace";

type Context = Parameters<typeof lockedThread>[0];
type FileRow = typeof files.$inferSelect;
const ttl = 86400000;
const sha = (body: Uint8Array) =>
  createHash("sha256").update(body).digest("hex");
function provider() {
  const value = process.env.FILE_STORAGE_PROVIDER?.trim() || "s3";
  if (value !== "filesystem" && value !== "s3")
    throw Error("Unsupported staging provider");
  return value;
}
function keyFor(id: string) {
  return "assistant-staging/" + id;
}
function checkedKey(row: FileRow) {
  if (row.storageKey !== keyFor(row.id) || row.storageProvider !== provider())
    throw Error("Staging storage mismatch");
  return row.storageKey;
}
export const reservation = z
  .object({
    threadId: z.string().uuid(),
    eventId: z.string().uuid(),
    ordinal: z.number().int().min(1).max(ASSISTANT_FILES_MAX),
    mimeType: z.enum(ASSISTANT_FILE_TYPES),
    sizeBytes: z.number().int().positive().max(ASSISTANT_FILE_MAX),
    checksumSha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

function summary(row: FileRow) {
  const {
    id,
    eventId,
    ordinal,
    mimeType,
    sizeBytes,
    storageStatus,
    expiresAt,
  } = row;
  return {
    id,
    eventId,
    ordinal,
    mimeType,
    sizeBytes,
    storageStatus,
    expiresAt,
  };
}
function scope(ctx: Context, threadId: string) {
  return and(
    eq(files.practiceId, ctx.practiceId),
    eq(files.uploadedBy, ctx.user.id),
    eq(files.threadId, threadId),
  );
}

export function reserveArtifact(
  ctx: Context,
  raw: z.input<typeof reservation>,
) {
  const input = reservation.parse(raw);
  return lockedThread(ctx, input.threadId, async (db, thread) => {
    const [event] = await db
      .select({ id: events.id, expiresAt: events.expiresAt })
      .from(events)
      .where(
        and(
          eq(events.practiceId, ctx.practiceId),
          eq(events.threadId, thread.id),
          eq(events.id, input.eventId),
          eq(events.actorType, "user"),
          eq(events.actorId, ctx.user.id),
          eq(events.eventType, "message.received"),
          or(isNull(events.expiresAt), gt(events.expiresAt, new Date())),
        ),
      );
    if (!event) throw Error("Message unavailable");
    const [old] = await db
      .select()
      .from(files)
      .where(
        and(
          scope(ctx, thread.id),
          eq(files.eventId, event.id),
          eq(files.ordinal, input.ordinal),
        ),
      );
    if (old) {
      if (
        old.checksumSha256 !== input.checksumSha256 ||
        old.mimeType !== input.mimeType ||
        old.sizeBytes !== input.sizeBytes ||
        !old.expiresAt ||
        old.expiresAt <= new Date() ||
        !["available", "pending_upload"].includes(old.storageStatus)
      )
        throw Error("Use a new message for replacement");
      return summary(old);
    }
    const [planned] = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.threadId, thread.id),
          eq(events.parentEventId, event.id),
          eq(events.eventType, "plan.proposed"),
        ),
      );
    if (planned) throw Error("Use a new message for late attachments");
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"staging:" + ctx.user.id},0))`,
    );
    const [usage] = await db
      .select({
        total: sql<number>`coalesce(sum(${files.sizeBytes}),0)`,
        count: sql<number>`count(*)`,
      })
      .from(files)
      .where(
        and(
          eq(files.practiceId, ctx.practiceId),
          eq(files.uploadedBy, ctx.user.id),
          isNull(files.deletedAt),
        ),
      );
    if (
      !usage ||
      Number(usage.count) >= 60 ||
      Number(usage.total) + input.sizeBytes > 64 * 1024 * 1024
    )
      throw Error("Staging quota exceeded");
    const id = randomUUID();
    const [row] = await db
      .insert(files)
      .values({
        ...input,
        id,
        practiceId: ctx.practiceId,
        uploadedBy: ctx.user.id,
        storageKey: keyFor(id),
        storageProvider: provider(),
        kind: input.mimeType === "application/pdf" ? "pdf" : "image",
        expiresAt: new Date(
          Math.min(
            Date.now() + ttl,
            thread.expiresAt?.getTime() ?? Infinity,
            event.expiresAt?.getTime() ?? Infinity,
          ),
        ),
      })
      .returning();
    return summary(row!);
  });
}

export function listArtifacts(ctx: Context, threadId: string) {
  return lockedThread(ctx, threadId, async (db) =>
    (
      await db
        .select({ file: files })
        .from(files)
        .innerJoin(
          events,
          and(
            eq(events.id, files.eventId),
            eq(events.threadId, files.threadId),
            eq(events.practiceId, files.practiceId),
          ),
        )
        .where(
          and(
            scope(ctx, threadId),
            gt(files.expiresAt, new Date()),
            isNull(files.deletedAt),
          ),
        )
        .orderBy(events.sequence, files.ordinal)
    )
      .map(({ file }) => file)
      .filter((row) =>
        ["pending_upload", "available"].includes(row.storageStatus),
      )
      .map(summary),
  );
}

function validate(row: FileRow, bytes: Uint8Array) {
  if (
    bytes.length !== row.sizeBytes ||
    !uploadBytesMatchMimeType(row.mimeType, bytes) ||
    sha(bytes) !== row.checksumSha256
  )
    throw Error("Invalid attachment");
}

// Reservation must commit before PUT. On retry inspect the original key first.
export function readArtifact(
  ctx: Context,
  threadId: string,
  id: string,
  upload?: Buffer,
) {
  return lockedThread(ctx, threadId, async (db) => {
    const [row] = await db
      .select()
      .from(files)
      .where(
        and(
          scope(ctx, threadId),
          eq(files.id, id),
          gt(files.expiresAt, new Date()),
          isNull(files.deletedAt),
        ),
      )
      .for("update");
    if (!row || !["available", "pending_upload"].includes(row.storageStatus))
      throw Error("Attachment unavailable");
    const key = checkedKey(row);
    if (upload) validate(row, upload);
    let result = await readPrimaryObject(key, {
      maxBytes: row.sizeBytes,
      versionId: row.objectVersionId ?? undefined,
    });
    if (
      result.status === "missing" &&
      upload &&
      row.storageStatus === "pending_upload"
    ) {
      const write = await uploadManagedFile(
        key,
        upload,
        row.mimeType,
        row.checksumSha256,
      );
      result = await readPrimaryObject(key, {
        maxBytes: row.sizeBytes,
        versionId: write.versionId,
      });
    }
    if (result.status !== "available") throw Error("Attachment unavailable");
    validate(row, result.body);
    if (!row.expiresAt || row.expiresAt <= new Date())
      throw Error("Attachment expired");
    if (row.storageStatus === "pending_upload")
      await db
        .update(files)
        .set({
          storageStatus: "available",
          verifiedAt: new Date(),
          objectVersionId: result.versionId ?? null,
        })
        .where(eq(files.id, id));
    return { mimeType: row.mimeType, body: Buffer.from(result.body) };
  });
}

// Run inside a system transaction. Promotion must take the same artifact row
// lock and check availability before creating an operation or binding a source.
export async function cleanupArtifact(
  db: Database,
  owner?: Pick<Context, "practiceId" | "user">,
) {
  const [row] = await db
    .select()
    .from(files)
    .where(
      sql`
 ${files.expiresAt} <= now() and ${files.deletedAt} is null
 ${owner ? sql`and ${files.practiceId}=${owner.practiceId} and ${files.uploadedBy}=${owner.user.id}` : sql``}
 and not exists (
 select 1 from assistant_task_sources s join assistant_tasks t on t.id=s.task_id
 where s.artifact_id=${files.id} and (
 (s.task_revision=t.revision and t.status not in ('completed','rejected','superseded','expired')
 and (t.expires_at is null or t.expires_at>now()))
 or exists(select 1 from assistant_operations o where o.task_id=t.id and o.task_revision=s.task_revision
 and o.status in ('pending','executing','reconciling'))))
 `,
    )
    .orderBy(files.expiresAt)
    .limit(1)
    .for("update", { skipLocked: true });
  if (!row) return "empty";
  try {
    const key = checkedKey(row);
    const current = await readPrimaryObject(key, {
      maxBytes: ASSISTANT_FILE_MAX,
      versionId: row.objectVersionId ?? undefined,
    });
    if (current.status === "failed") throw Error();
    if (current.status === "available") {
      await deleteFile(key, current.versionId);
    }
    if (
      (await readPrimaryObject(key, { maxBytes: ASSISTANT_FILE_MAX }))
        .status !== "missing"
    )
      throw Error();
  } catch {
    await db
      .update(files)
      .set({
        storageStatus: "cleanup_pending",
        expiresAt: new Date(Date.now() + 300000),
      })
      .where(eq(files.id, row.id));
    return "retry";
  }
  await db
    .update(files)
    .set({
      storageStatus: "deleted",
      deletedAt: new Date(),
      originalName: null,
      metadata: {},
    })
    .where(eq(files.id, row.id));
  return "deleted";
}
