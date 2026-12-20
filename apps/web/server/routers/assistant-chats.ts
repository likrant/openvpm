import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { assistantChats, auditLog, patients, practices } from "@openpims/db";
import { assistantChatTurnsSchema } from "@/lib/assistant/chat-history";
import { createRouter, protectedProcedure, requireFeature, requireRole } from "../trpc";

const procedure = protectedProcedure.use(requireRole("admin", "veterinarian")).use(requireFeature("agent"));
const id = z.object({ id: z.string().uuid() }).strict();
export const assistantChatsRouter = createRouter({
  list: procedure.query(async ({ ctx }) => {
    const rows = await ctx.db.select({ id: assistantChats.id, updatedAt: assistantChats.updatedAt, expiresAt: assistantChats.expiresAt, title: sql<string>`left(coalesce(${assistantChats.turns}->0->>'text', ''), 80)` }).from(assistantChats)
      .where(and(eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id), gt(assistantChats.expiresAt, new Date())))
      .orderBy(desc(assistantChats.updatedAt)).limit(50);
    return rows;
  }),
  get: procedure.input(id).query(async ({ ctx, input }) => {
    const [row] = await ctx.db.select({ turns: assistantChats.turns }).from(assistantChats).where(and(eq(assistantChats.id, input.id), eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id), gt(assistantChats.expiresAt, new Date()))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    return { turns: assistantChatTurnsSchema.parse(row.turns) };
  }),
  selectPatient: procedure.input(z.object({ id: z.string().uuid(), patientId: z.string().uuid().nullable() }).strict()).mutation(async ({ ctx, input }) => {
    const [chat] = await ctx.db.select({ turns: assistantChats.turns }).from(assistantChats).where(and(eq(assistantChats.id, input.id), eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id), gt(assistantChats.expiresAt, new Date()))).for("update").limit(1);
    if (!chat) throw new TRPCError({ code: "NOT_FOUND" });
    if (input.patientId) {
      const [patient] = await ctx.db.select({ id: patients.id }).from(patients).innerJoin(practices, and(eq(practices.id, patients.practiceId), isNull(practices.deletedAt))).where(and(eq(patients.id, input.patientId), eq(patients.practiceId, ctx.practiceId), isNull(patients.deletedAt))).for("share", { of: patients }).limit(1);
      if (!patient) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
    }
    const turns = assistantChatTurnsSchema.parse(chat.turns);
    if (!turns.length) throw new TRPCError({ code: "PRECONDITION_FAILED" });
    turns[turns.length - 1] = { ...turns[turns.length - 1]!, patientContextId: input.patientId };
    await ctx.db.update(assistantChats).set({ turns }).where(and(eq(assistantChats.id, input.id), eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id)));
    return { patientId: input.patientId };
  }),
  delete: procedure.input(id).mutation(async ({ ctx, input }) => {
    const [deleted] = await ctx.db.delete(assistantChats).where(and(eq(assistantChats.id, input.id), eq(assistantChats.practiceId, ctx.practiceId), eq(assistantChats.createdBy, ctx.user.id))).returning({ id: assistantChats.id });
    if (!deleted) throw new TRPCError({ code: "NOT_FOUND" });
    await ctx.db.insert(auditLog).values({ practiceId: ctx.practiceId, userId: ctx.user.id, entityType: "assistant_chat", entityId: deleted.id, action: "deleted", changes: {} });
    return { id: deleted.id };
  }),
});
