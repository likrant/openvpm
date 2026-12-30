import { NextResponse } from "next/server";
import { cleanupArtifact } from "@/server/assistant-artifacts";
import { cleanupExpiredRateLimitBuckets } from "@/lib/rate-limit";
import { cronAuthError } from "@/lib/cron-auth";
import { alertOps } from "@/lib/alerts";
import { reportCronHeartbeat } from "@/lib/cron-heartbeat";
import { db } from "@openpims/db/client";
import { withSystem } from "@/lib/tenant-db";
import { purgeStaleScribeTranscripts } from "@/lib/scribe/visit-store";
import { purgeExpiredAssistantChats, purgeExpiredAssistantRegistrations } from "@/lib/assistant/retention";
import { purgeAbandonedFormUploads } from "@/lib/forms/uploads";

/**
 * Scribe transcripts are deleted when a visit's note is finalized; this
 * removes any a visit left behind. It runs whether or not Scribe is switched
 * on, so switching Scribe off never strands transcripts nobody can see, and it
 * never fails the rate-limit cleanup it rides along with.
 */
async function purgeScribeTranscripts(): Promise<number | null> {
  try {
    return await withSystem(db, (tx) => purgeStaleScribeTranscripts(tx));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void alertOps("Scribe transcript cleanup failed", message);
    return null;
  }
}

const FORM_UPLOAD_PURGE_MS = 30_000;

/**
 * Files attached to a form that was never sent are deleted after two days,
 * so an abandoned page leaves nothing behind. Anyone with a form's link can
 * attach files, so this goes on until none are left or its time is up. Like
 * the transcripts, it never fails the cleanup it rides along with.
 */
async function purgeFormUploads(): Promise<number | null> {
  const stopAt = Date.now() + FORM_UPLOAD_PURGE_MS;
  let deleted = 0;
  try {
    let more = true;
    while (more && Date.now() < stopAt) {
      const batch = await withSystem(db, (tx) => purgeAbandonedFormUploads(tx));
      deleted += batch.deleted;
      more = batch.more;
    }
    return deleted;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void alertOps("Abandoned form upload cleanup failed", message);
    return null;
  }
}

/** Expired unconfirmed assistant plans may contain identifying information. */
async function purgeAssistantDrafts(): Promise<number | null> {
  try { return await withSystem(db, async tx => (await purgeExpiredAssistantRegistrations(tx)) + (await purgeExpiredAssistantChats(tx))); }
  catch { void alertOps("Assistant registration cleanup failed", "Expired registration drafts could not be removed."); return null; }
}

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const authError = cronAuthError(request);
  if (authError) return authError;

  try {
    const result = await cleanupExpiredRateLimitBuckets();
    const scribeTranscriptsDeleted = await purgeScribeTranscripts();
    const formUploadsDeleted = await purgeFormUploads();
    const assistantDraftsDeleted = await purgeAssistantDrafts();
    try {
      const deadline = Date.now() + 5000;
      for (let i = 0; i < 50 && Date.now() < deadline; i++) {
        const state = await withSystem(db, cleanupArtifact);
        if (state === "empty") break;
        if (state === "retry") throw new Error();
      }
    } catch {
      void alertOps("Assistant attachment cleanup failed", "Retry pending");
    }
    await reportCronHeartbeat({
      job: "rate-limit-cleanup",
      status: "ok",
      detail: `${result.deleted} expired rate-limit buckets deleted`,
      metrics: {
        deleted: result.deleted,
        ...(scribeTranscriptsDeleted === null
          ? {}
          : { scribeTranscriptsDeleted }),
        ...(formUploadsDeleted === null ? {} : { formUploadsDeleted }),
        ...(assistantDraftsDeleted === null ? {} : { assistantDraftsDeleted }),
      },
    });
    return NextResponse.json({
      deleted: result.deleted,
      cutoff: result.cutoff.toISOString(),
      ...(assistantDraftsDeleted === null ? {} : { assistantDraftsDeleted }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void alertOps("Rate-limit cleanup failed", message);
    await reportCronHeartbeat({
      job: "rate-limit-cleanup",
      status: "failed",
      detail: message,
    });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
