import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@openpims/db/client";
import { classify } from "@/lib/assistant/meaning";
import { historyRules } from "@/lib/assistant/prompts/history";
import { assertMayCallProvider, recordScribeAudit } from "@/lib/scribe/guards";
import { recordUsageEvent } from "@/lib/billing/usage";
import { PATIENT_HISTORY_MAX_PAGE_SIZE } from "@/lib/records/patient-history";
import { lockedThread } from "../assistant-workspace";
import { procedure, uuid, conflict } from "./assistant-thread";
import { recordsRouter } from "./records";

export const history = procedure
  .input(
    z.object({
      threadId: uuid,
      patientId: uuid,
      question: z.string().trim().min(1).max(2000),
    }),
  )
  .mutation(async ({ ctx, input }) => {
    const check = () =>
      lockedThread(
        { db, practiceId: ctx.practiceId, user: ctx.user },
        input.threadId,
        async (_, thread) => {
          if (thread.patientId !== input.patientId) throw conflict();
          return thread.revision;
        },
      );
    const revision = await check();
    const read = () =>
      recordsRouter
        .createCaller({ db, session: ctx.session })
        .searchPatientHistory({
          patientId: input.patientId,
          limit: PATIENT_HISTORY_MAX_PAGE_SIZE,
          state: "current",
        });
    const { items, total } = await read();
    const scope = { patientId: input.patientId, total, reviewed: items.length };
    if (!items.length) return { ...scope, results: [] };
    await assertMayCallProvider(ctx, {
      name: "assistant-prepare",
      perMinute: 12,
      message: "Please wait before trying again.",
      unit: "ai_action",
    });
    const entries = items.map(
      ({ recordType, occurredAt, title, summary }, i) => ({
        position: i + 1,
        recordType,
        occurredAt,
        title,
        summary: summary?.slice(0, 1200),
      }),
    );
    const { output, usage } = await classify(
      z.object({
        positions: z.array(z.number().int().min(1).max(items.length)).max(10),
      }),
      historyRules,
      { question: input.question, entries },
      AbortSignal.timeout(60000),
    );
    await recordUsageEvent(
      ctx.db,
      {
        practiceId: ctx.practiceId,
        feature: "agent",
        sourceKey: "assistant:" + randomUUID(),
        model: usage,
      },
      { afterCommit: ctx.postCommitEffect },
    );
    await recordScribeAudit(ctx, "drafted", {
      documents: 0,
      textLength: input.question.length,
    });
    if (
      (await check()) !== revision ||
      JSON.stringify(items) !== JSON.stringify((await read()).items)
    )
      throw conflict();
    return {
      ...scope,
      results: Array.from(new Set(output.positions), (i) => items[i - 1]!),
    };
  });
