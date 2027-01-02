import { sql } from "drizzle-orm";
import type { Database } from "@openpims/db/client";

/** Serialize assistant duplicate checks with standard dashboard creations. */
export async function lockRegistration(db: Database, practiceId: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`assistant-confirm:${practiceId}`}, 0))`);
}
