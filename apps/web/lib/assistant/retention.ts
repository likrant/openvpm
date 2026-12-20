import { and, lt, ne } from "drizzle-orm";
import { assistantChats, assistantDocumentDrafts, assistantRegistrationDrafts } from "@openpims/db";
import type { Database } from "@openpims/db/client";

/** Delete expired unconfirmed plans; completed results remain for safe retries. */
export async function purgeExpiredAssistantRegistrations(db: Database, now = new Date()): Promise<number> {
  const rows = await db.delete(assistantRegistrationDrafts).where(and(lt(assistantRegistrationDrafts.expiresAt, now), ne(assistantRegistrationDrafts.status, "completed"))).returning({ id: assistantRegistrationDrafts.id });
  const docs = await db.delete(assistantDocumentDrafts).where(and(lt(assistantDocumentDrafts.expiresAt, now), ne(assistantDocumentDrafts.status, "completed"))).returning({ id: assistantDocumentDrafts.id });
  return rows.length + docs.length;
}

/** Delete expired chat transcripts and model responses when the cleanup job runs. */
export async function purgeExpiredAssistantChats(db: Database, now = new Date()): Promise<number> {
  const rows = await db.delete(assistantChats).where(lt(assistantChats.expiresAt, now)).returning({ id: assistantChats.id });
  return rows.length;
}
