import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { assistantDocumentDrafts, auditLog, patients, clients } from "@openpims/db";
import { createRouter, protectedProcedure, requireFeature, requireRole } from "../trpc";
import { documentChartText, documentImportPlanSchema } from "@/lib/assistant/document-import";
import { createPatientChartNote, patientNoteCreateInput } from "./patient-notes";
import { createLabResultInput, createLabResultRecord } from "./records";

const procedure = protectedProcedure.use(requireRole("admin", "veterinarian")).use(requireFeature("agent")).use(async ({ next }) => {
  const result = await next();
  if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR") throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Document import could not be completed." });
  return result;
});
const idInput = z.object({ id: z.string().uuid() }).strict();
const storedPlan = z.object({ patientHash: z.string().length(64), plan: documentImportPlanSchema, noteId: z.string().uuid(), labIds: z.array(z.string().uuid()).max(40) }).strict();

const patientSelection = { id: patients.id, name: patients.name, species: patients.species, breed: patients.breed, dob: patients.dob, status: patients.status, clientId: patients.clientId, firstName: clients.firstName, lastName: clients.lastName };
const fingerprint = (patient: unknown) => createHash("sha256").update(JSON.stringify(patient)).digest("hex");

export const assistantDocumentsRouter = createRouter({
  active: procedure.query(async ({ ctx }) => {
    const [row] = await ctx.db.select({ id: assistantDocumentDrafts.id }).from(assistantDocumentDrafts).where(and(eq(assistantDocumentDrafts.practiceId, ctx.practiceId), eq(assistantDocumentDrafts.createdBy, ctx.user.id), eq(assistantDocumentDrafts.status, "pending"), gt(assistantDocumentDrafts.expiresAt, new Date()))).orderBy(desc(assistantDocumentDrafts.createdAt)).limit(1);
    return row ?? null;
  }),
  preview: procedure.input(documentImportPlanSchema).mutation(async ({ ctx, input }) => {
    const [patient] = await ctx.db.select(patientSelection).from(patients).innerJoin(clients, and(eq(clients.id, patients.clientId), eq(clients.practiceId, ctx.practiceId), isNull(clients.deletedAt))).where(and(eq(patients.id, input.patientId), eq(patients.practiceId, ctx.practiceId), isNull(patients.deletedAt))).for("share", { of: patients }).limit(1);
    if (!patient) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
    await ctx.db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`assistant-document:${ctx.practiceId}:${ctx.user.id}`}, 0))`);
    const payload = { patientHash: fingerprint(patient), plan: input, noteId: randomUUID(), labIds: input.findings.map(() => randomUUID()) };
    await ctx.db.update(assistantDocumentDrafts).set({ status: "discarded", plan: null }).where(and(eq(assistantDocumentDrafts.practiceId, ctx.practiceId), eq(assistantDocumentDrafts.createdBy, ctx.user.id), eq(assistantDocumentDrafts.status, "pending")));
    const [draft] = await ctx.db.insert(assistantDocumentDrafts).values({ practiceId: ctx.practiceId, createdBy: ctx.user.id, expiresAt: new Date(Date.now() + 86400000), plan: payload }).returning({ id: assistantDocumentDrafts.id });
    if (!draft) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    await ctx.db.insert(auditLog).values({ practiceId: ctx.practiceId, userId: ctx.user.id, entityType: "assistant_document", entityId: draft.id, action: "previewed", changes: {} });
    return { id: draft.id, patient };
  }),
  get: procedure.input(idInput).query(async ({ ctx, input }) => {
    const [draft] = await ctx.db.select().from(assistantDocumentDrafts).where(and(eq(assistantDocumentDrafts.id, input.id), eq(assistantDocumentDrafts.practiceId, ctx.practiceId), eq(assistantDocumentDrafts.createdBy, ctx.user.id))).limit(1);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND" });
    if (draft.status === "completed") return { status: "completed" as const, result: draft.result as { patientId: string; noteId: string; labIds: string[] } };
    if (draft.status !== "pending" || draft.expiresAt <= new Date()) return { status: "expired" as const };
    const { plan, patientHash } = storedPlan.parse(draft.plan);
    const [patient] = await ctx.db.select(patientSelection).from(patients).innerJoin(clients, and(eq(clients.id, patients.clientId), eq(clients.practiceId, ctx.practiceId), isNull(clients.deletedAt))).where(and(eq(patients.id, plan.patientId), eq(patients.practiceId, ctx.practiceId), isNull(patients.deletedAt))).limit(1);
    if (!patient) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
    return { status: "pending" as const, plan, patient, changed: fingerprint(patient) !== patientHash };
  }),
  discard: procedure.input(idInput).mutation(async ({ ctx, input }) => {
    const [draft] = await ctx.db.select().from(assistantDocumentDrafts).where(and(eq(assistantDocumentDrafts.id, input.id), eq(assistantDocumentDrafts.practiceId, ctx.practiceId), eq(assistantDocumentDrafts.createdBy, ctx.user.id))).for("update").limit(1);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND" });
    if (draft.status === "completed") return { status: "completed" as const };
    await ctx.db.update(assistantDocumentDrafts).set({ status: "discarded", plan: null }).where(eq(assistantDocumentDrafts.id, draft.id));
    return { status: "discarded" as const };
  }),
  confirm: procedure.input(idInput).mutation(async ({ ctx, input }) => {
    const [draft] = await ctx.db.select().from(assistantDocumentDrafts).where(and(eq(assistantDocumentDrafts.id, input.id), eq(assistantDocumentDrafts.practiceId, ctx.practiceId), eq(assistantDocumentDrafts.createdBy, ctx.user.id))).for("update").limit(1);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND" });
    if (draft.status === "completed") return { ...(draft.result as { patientId: string; noteId: string; labIds: string[] }), replay: true };
    if (draft.status !== "pending" || draft.expiresAt <= new Date()) throw new TRPCError({ code: "CONFLICT", message: "Review expired; please review again." });
    const { plan, noteId, labIds, patientHash } = storedPlan.parse(draft.plan);
    const [patient] = await ctx.db.select(patientSelection).from(patients).innerJoin(clients, and(eq(clients.id, patients.clientId), eq(clients.practiceId, ctx.practiceId), isNull(clients.deletedAt))).where(and(eq(patients.id, plan.patientId), eq(patients.practiceId, ctx.practiceId), isNull(patients.deletedAt))).for("share", { of: patients }).limit(1);
    if (!patient || fingerprint(patient) !== patientHash) throw new TRPCError({ code: "CONFLICT", message: "Patient details changed. Review again." });
    const note = await createPatientChartNote(ctx, patientNoteCreateInput.parse({ patientId: plan.patientId, operationId: noteId, noteType: "general", content: documentChartText(plan) }));
    const createdIds: string[] = [];
    if (plan.destination === "lab_results") {
      for (let i = 0; i < plan.findings.length; i++) {
        const finding = plan.findings[i]!;
        if (!finding.value) continue;
        const lab = await createLabResultRecord(ctx, createLabResultInput.parse({ patientId: plan.patientId, testName: `${plan.title}: ${finding.label}`, resultValue: finding.value, unit: finding.unit || undefined, status: "completed", resultFlag: "unknown", operationId: labIds[i]! }));
        createdIds.push(lab.id);
      }
    }
    const result = { patientId: plan.patientId, noteId: note.id, labIds: createdIds };
    await ctx.db.update(assistantDocumentDrafts).set({ status: "completed", plan: null, result }).where(eq(assistantDocumentDrafts.id, draft.id));
    await ctx.db.insert(auditLog).values({ practiceId: ctx.practiceId, userId: ctx.user.id, entityType: "assistant_document", entityId: draft.id, action: "confirmed", changes: {} });
    return { ...result, replay: false };
  }),
});
