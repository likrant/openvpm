import { db } from "@openpims/db/client";
import { withTenant } from "@/lib/tenant-db";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import { ASSISTANT_BASE64_MAX } from "@/lib/assistant/proposal";
import {
  listArtifacts,
  readArtifact,
  reservation,
  cleanupArtifact,
  reserveArtifact,
} from "../assistant-artifacts";

const staff = protectedProcedure
  .use(requireRole("admin", "veterinarian"))
  .use(requireFeature("agent"))
  .use(async ({ next }) => {
    const result = await next();
    if (!result.ok)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Attachment unavailable. Check the original or retry.",
      });
    return result;
  });
const thread = z.object({ threadId: z.string().uuid() }).strict();
const item = thread.extend({ id: z.string().uuid() });
export const assistantArtifactsRouter = createRouter({
  reserve: staff.input(reservation).mutation(async ({ ctx, input }) => {
    // Reclaim expired staging objects even on installations without cron.
    // Keep storage cleanup independent of the reservation transaction.
    await withTenant(db, ctx.practiceId, (tx) => cleanupArtifact(tx, ctx));
    return reserveArtifact(ctx, input);
  }),
  list: staff
    .input(thread)
    .query(({ ctx, input }) => listArtifacts(ctx, input.threadId)),
  upload: staff
    .input(item.extend({ bytes: z.string().min(1).max(ASSISTANT_BASE64_MAX) }))
    .mutation(async ({ ctx, input }) => {
      const body = Buffer.from(input.bytes, "base64");
      if (body.toString("base64") !== input.bytes)
        throw new TRPCError({ code: "BAD_REQUEST" });
      await readArtifact(ctx, input.threadId, input.id, body);
      return { id: input.id };
    }),
  preview: staff.input(item).mutation(async ({ ctx, input }) => {
    const file = await readArtifact(ctx, input.threadId, input.id);
    return { mimeType: file.mimeType, bytes: file.body.toString("base64") };
  }),
});
