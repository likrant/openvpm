import { and, eq, inArray, isNull, lt, ne } from "drizzle-orm";
import { files, assistantChats, assistantDocumentDrafts, assistantRegistrationDrafts } from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { assistantTasks } from "@openpims/db";
import { z } from "zod";
export async function retireReview(db: Database, practiceId: string, review: unknown) {
  const parsed = z.object({ uploadKey: z.string().uuid() }).safeParse(review);
  if (parsed.success) await retireDocumentReservations(db, practiceId, [parsed.data.uploadKey]);
}

// Only uncommitted manifests linked to retired assistant drafts can be released.
// Keep the storage key for cleanup. Never delete bytes or change available originals.
export async function retireDocumentReservations(db: Database, practiceId: string, ids: string[]) {
  if (!ids.length) return;
  await db
    .update(files)
    .set({ storageStatus: "cleanup_pending", deletedAt: new Date() })
    .where(
      and(
        eq(files.practiceId, practiceId),
        inArray(files.idempotencyKey, ids),
        eq(files.storageStatus, "pending_upload"),
        isNull(files.deletedAt),
        inArray(files.source, ["lab_report", "external_record"]),
      ),
    );
}

/** Delete expired unconfirmed plans; completed results remain for safe retries. */
export async function purgeExpiredAssistantRegistrations(db: Database, now = new Date()): Promise<number> {
  const rows = await db
    .delete(assistantRegistrationDrafts)
    .where(
      and(
        lt(assistantRegistrationDrafts.expiresAt, now),
        ne(assistantRegistrationDrafts.status, "completed"),
      ),
    )
    .returning({ id: assistantRegistrationDrafts.id });
  const docs = await db
    .delete(assistantDocumentDrafts)
    .where(and(lt(assistantDocumentDrafts.expiresAt, now), ne(assistantDocumentDrafts.status, "completed")))
    .returning({
      id: assistantDocumentDrafts.id,
      practiceId: assistantDocumentDrafts.practiceId,
    });
  const byPractice = new Map<string, string[]>();
  const expired = await db
    .select({
      id: assistantTasks.id,
      practice: assistantTasks.practiceId,
      review: assistantTasks.expectedVersion,
    })
    .from(assistantTasks)
    .where(
      and(
        lt(assistantTasks.expiresAt, now),
        eq(assistantTasks.status, "ready"),
        inArray(assistantTasks.kind, ["document.attach", "laboratory.import"]),
      ),
    )
    .limit(100)
    .for("update", { skipLocked: true });
  for (const row of expired) await retireReview(db, row.practice, row.review);
  if (expired.length)
    await db
      .update(assistantTasks)
      .set({ status: "expired", expectedVersion: null, updatedAt: now })
      .where(
        inArray(
          assistantTasks.id,
          expired.map((row) => row.id),
        ),
      );
  for (const { practiceId, id } of docs) {
    const ids = byPractice.get(practiceId) ?? [];
    ids.push(id);
    byPractice.set(practiceId, ids);
  }
  for (const [practice, ids] of byPractice) await retireDocumentReservations(db, practice, ids);
  return rows.length + docs.length + expired.length;
}

/** Delete expired chat transcripts and model responses when the cleanup job runs. */
export async function purgeExpiredAssistantChats(db: Database, now = new Date()): Promise<number> {
  const rows = await db
    .delete(assistantChats)
    .where(lt(assistantChats.expiresAt, now))
    .returning({ id: assistantChats.id });
  return rows.length;
}
