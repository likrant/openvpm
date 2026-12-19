import { and, lt, ne } from "drizzle-orm";
import { assistantRegistrationDrafts } from "@openpims/db";
import type { Database } from "@openpims/db/client";

/** Delete expired unconfirmed plans; completed results remain for safe retries. */
export async function purgeExpiredAssistantRegistrations(db: Database, now = new Date()): Promise<number> {
  const rows = await db.delete(assistantRegistrationDrafts).where(and(lt(assistantRegistrationDrafts.expiresAt, now), ne(assistantRegistrationDrafts.status, "completed"))).returning({ id: assistantRegistrationDrafts.id });
  return rows.length;
}
