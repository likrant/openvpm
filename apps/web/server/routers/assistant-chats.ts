import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { appointments, soapNotes, assistantChats, auditLog, patients, practices } from "@openpims/db";
import { assistantChatTurnsSchema } from "@/lib/assistant/chat-history";
import { createRouter, protectedProcedure, requireFeature, requireRole } from "../trpc";

const procedure = protectedProcedure.use(requireRole("admin", "veterinarian")).use(requireFeature("agent"));
const id = z.object({ id: z.string().uuid() }).strict();
export const assistantChatsRouter = createRouter({
  resumeVisit: procedure.query(async ({ ctx }) => {
    const [last] = await ctx.db
      .select({
        appointmentId: appointments.id,
        patientId: soapNotes.patientId,
        updated: soapNotes.updatedAt,
      })
      .from(soapNotes)
      .innerJoin(
        appointments,
        and(
          eq(appointments.id, soapNotes.appointmentId),
          eq(appointments.patientId, soapNotes.patientId),
          eq(appointments.practiceId, ctx.practiceId),
          inArray(appointments.status, ["checked_in", "in_exam"]),
          isNull(appointments.deletedAt),
        ),
      )
      .where(
        and(
          eq(soapNotes.practiceId, ctx.practiceId),
          eq(soapNotes.authorId, ctx.user.id),
          eq(soapNotes.status, "draft"),
          isNull(soapNotes.deletedAt),
          gt(soapNotes.updatedAt, new Date(Date.now() - 86400000)),
        ),
      )
      .orderBy(desc(soapNotes.updatedAt), desc(soapNotes.id))
      .limit(1);
    return last
      ? {
          appointmentId: last.appointmentId,
          patientId: last.patientId,
          expires: last.updated.getTime() + 86400000,
        }
      : null;
  }),
  list: procedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        id: assistantChats.id,
        updatedAt: assistantChats.updatedAt,
        expiresAt: assistantChats.expiresAt,
        title: sql<string>`left(coalesce(${assistantChats.turns}->0->>'text', ''), 80)`,
      })
      .from(assistantChats)
      .where(
        and(
          eq(assistantChats.practiceId, ctx.practiceId),
          eq(assistantChats.createdBy, ctx.user.id),
          gt(assistantChats.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(assistantChats.updatedAt))
      .limit(50);
    return rows;
  }),
  get: procedure.input(id).query(async ({ ctx, input }) => {
    const [row] = await ctx.db
      .select({ turns: assistantChats.turns })
      .from(assistantChats)
      .where(
        and(
          eq(assistantChats.id, input.id),
          eq(assistantChats.practiceId, ctx.practiceId),
          eq(assistantChats.createdBy, ctx.user.id),
          gt(assistantChats.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    return { turns: assistantChatTurnsSchema.parse(row.turns) };
  }),
  selectPatient: procedure
    .input(
      z
        .object({
          id: z.string().uuid(),
          patientId: z.string().uuid().nullable(),
          visit: z.object({ id: z.string().uuid(), turnCount: z.number().int().positive() }).optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const [chat] = await ctx.db
        .select({ turns: assistantChats.turns })
        .from(assistantChats)
        .where(
          and(
            eq(assistantChats.id, input.id),
            eq(assistantChats.practiceId, ctx.practiceId),
            eq(assistantChats.createdBy, ctx.user.id),
            gt(assistantChats.expiresAt, new Date()),
          ),
        )
        .for("update")
        .limit(1);
      if (!chat) throw new TRPCError({ code: "NOT_FOUND" });
      if (input.patientId) {
        const [patient] = await ctx.db
          .select({ id: patients.id })
          .from(patients)
          .innerJoin(practices, and(eq(practices.id, patients.practiceId), isNull(practices.deletedAt)))
          .where(
            and(
              eq(patients.id, input.patientId),
              eq(patients.practiceId, ctx.practiceId),
              isNull(patients.deletedAt),
            ),
          )
          .for("share", { of: patients })
          .limit(1);
        if (!patient) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      }
      const turns = assistantChatTurnsSchema.parse(chat.turns);
      if (!turns.length) throw new TRPCError({ code: "PRECONDITION_FAILED" });
      const last = turns.at(-1)!;
      if (input.visit) {
        if (
          !input.patientId ||
          last.patientContextId !== input.patientId ||
          last.appointmentId ||
          turns.length !== input.visit.turnCount ||
          !last.proposal.clinical?.length ||
          last.identityReviewRequired
        ) {
          throw new TRPCError({ code: "CONFLICT" });
        }
        const [visit] = await ctx.db
          .select({ id: appointments.id })
          .from(appointments)
          .where(
            and(
              eq(appointments.id, input.visit.id),
              eq(appointments.patientId, input.patientId),
              eq(appointments.practiceId, ctx.practiceId),
              eq(appointments.status, "in_exam"),
              isNull(appointments.deletedAt),
            ),
          )
          .for("share")
          .limit(1);
        if (!visit) throw new TRPCError({ code: "PRECONDITION_FAILED" });
        last.appointmentId = visit.id;
      } else {
        if (last.patientContextId === input.patientId) return { patientId: input.patientId };
        if (!input.patientId || last.patientContextId || last.appointmentId) {
          throw new TRPCError({ code: "CONFLICT", message: "Start a new chat for another patient." });
        }
        last.patientContextId = input.patientId;
      }
      await ctx.db
        .update(assistantChats)
        .set({ turns })
        .where(
          and(
            eq(assistantChats.id, input.id),
            eq(assistantChats.practiceId, ctx.practiceId),
            eq(assistantChats.createdBy, ctx.user.id),
          ),
        );
      return { patientId: input.patientId };
    }),
  delete: procedure.input(id).mutation(async ({ ctx, input }) => {
    const [deleted] = await ctx.db
      .delete(assistantChats)
      .where(
        and(
          eq(assistantChats.id, input.id),
          eq(assistantChats.practiceId, ctx.practiceId),
          eq(assistantChats.createdBy, ctx.user.id),
        ),
      )
      .returning({ id: assistantChats.id });
    if (!deleted) throw new TRPCError({ code: "NOT_FOUND" });
    await ctx.db.insert(auditLog).values({
      practiceId: ctx.practiceId,
      userId: ctx.user.id,
      entityType: "assistant_chat",
      entityId: deleted.id,
      action: "deleted",
      changes: {},
    });
    return { id: deleted.id };
  }),
});
