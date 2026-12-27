import { and, eq, inArray, isNull, lt, ne } from "drizzle-orm";
import { files, assistantChats, assistantDocumentDrafts, assistantRegistrationDrafts } from "@openpims/db";
import type { Database } from "@openpims/db/client";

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
    .returning({ id: assistantDocumentDrafts.id, practiceId: assistantDocumentDrafts.practiceId });
  const byPractice = new Map<string, string[]>();
  for (const { practiceId, id } of docs) {
    const ids = byPractice.get(practiceId) ?? [];
    ids.push(id);
    byPractice.set(practiceId, ids);
  }
  for (const [practice, ids] of byPractice) await retireDocumentReservations(db, practice, ids);
  return rows.length + docs.length;
}

/** Delete expired chat transcripts and model responses when the cleanup job runs. */
export async function purgeExpiredAssistantChats(db: Database, now = new Date()): Promise<number> {
  const rows = await db
    .delete(assistantChats)
    .where(lt(assistantChats.expiresAt, now))
    .returning({ id: assistantChats.id });
  return rows.length;
}
