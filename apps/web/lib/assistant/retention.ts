import { sql, and, eq, inArray, isNull, lt, ne } from "drizzle-orm";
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
        inArray(assistantTasks.status, ["draft", "ready", "approved", "blocked", "needs_input", "failed", "rejected", "superseded"]),
        sql`not exists (select 1 from assistant_operations o where o.task_id=${assistantTasks.id} and o.status in ('pending','executing','reconciling'))`,
      ),
    )
    .limit(100)
    .for("update", { skipLocked: true });
  for (const row of expired) await retireReview(db, row.practice, row.review);
  if (expired.length)
    await db
      .update(assistantTasks)
      .set({ status: "expired", title: "Expired", input: {}, validation: null, expectedVersion: null, updatedAt: now })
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
  // Keep the audit graph, promoted chart data and immutable receipts. Only
  // retire a conversation when no effect still needs its evidence.
  const retired = await db.execute(sql`
    with due as (
      select id from assistant_threads t
      where expires_at <= ${now.toISOString()}::timestamptz and status <> 'expired'
        and not exists (select 1 from assistant_operations o where o.thread_id=t.id
          and o.status in ('pending','executing','reconciling'))
        and not exists (select 1 from assistant_tasks a where a.thread_id=t.id
          and a.status in ('ready','executing','reconciling'))
      order by expires_at limit 20 for update skip locked
    ), messages as (
      update assistant_events set content=null, payload=null
      where thread_id in (select id from due) and (content is not null or payload is not null)
    ), evidence as (
      update assistant_task_sources set locator=null where thread_id in (select id from due)
    ), drafts as (
      update assistant_tasks set title='Expired', input='{}', validation=null, expected_version=null
      where thread_id in (select id from due)
    )
    update assistant_threads set title=null, context='{}', status='expired'
    where id in (select id from due) returning id
  `);
  return rows.length + retired.length;
}
