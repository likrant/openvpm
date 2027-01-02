import { SCRIBE_LANGUAGES } from "@/lib/scribe/language";
import { eq, desc } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { assistantEvents as events } from "@openpims/db";
import { type Database } from "@openpims/db/client";
import { protectedProcedure, requireFeature, requireRole } from "../trpc";

export const procedure = protectedProcedure
  .use(requireRole("admin", "veterinarian"))
  .use(requireFeature("agent"));
export const uuid = z.string().uuid();
export const language = z.enum(SCRIBE_LANGUAGES);
export const message = z.object({ threadId: uuid, eventId: uuid }).strict();
export const conflict = () =>
  new TRPCError({
    code: "CONFLICT",
    message: "Review the current conversation again.",
  });
export async function nextSequence(db: Database, threadId: string) {
  const [last] = await db
    .select({ n: events.sequence })
    .from(events)
    .where(eq(events.threadId, threadId))
    .orderBy(desc(events.sequence))
    .limit(1);
  return (last?.n ?? 0) + 1;
}
