import { retireDocumentReservations } from "@/lib/assistant/retention";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { appointments, files, assistantDocumentDrafts, auditLog, patients, clients } from "@openpims/db";
import {
  reserveManagedUpload,
  putAndVerifyManagedUpload,
  finalizeManagedUploadManifest,
} from "@/lib/managed-file-upload";
import { decodeAssistantFile, ASSISTANT_BASE64_MAX } from "@/lib/assistant/proposal";
import type { DocumentImportPlan } from "@/lib/assistant/document-import";
import type { Database } from "@openpims/db/client";
import { createRouter, protectedProcedure, requireFeature, requireRole } from "../trpc";
import {
  documentChartText,
  documentImportPlanSchema,
  hasDocumentValues,
} from "@/lib/assistant/document-import";
import { createPatientChartNote, patientNoteCreateInput } from "./patient-notes";
import { createLabResultInput, createLabResultRecord } from "./records";
import { publishedReports, reportInfo } from "../assistant-reports";

const procedure = protectedProcedure
  .use(requireRole("admin", "veterinarian"))
  .use(requireFeature("agent"))
  .use(async ({ next }) => {
    const result = await next();
    if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR")
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Document import could not be completed.",
      });
    return result;
  });
const idInput = z.object({ id: z.string().uuid() }).strict();
const storedPlan = z
  .object({
    patientHash: z.string().length(64),
    plan: documentImportPlanSchema,
    noteId: z.string().uuid(),
    labIds: z.array(z.string().uuid()).max(40),
  })
  .strict();

const patientSelection = {
  id: patients.id,
  name: patients.name,
  species: patients.species,
  breed: patients.breed,
  dob: patients.dob,
  status: patients.status,
  clientId: patients.clientId,
  firstName: clients.firstName,
  lastName: clients.lastName,
};
const fingerprint = (patient: unknown) => createHash("sha256").update(JSON.stringify(patient)).digest("hex");

export function signature(plan: DocumentImportPlan) {
  return fingerprint(
    plan.findings
      .filter((row) => row.value)
      .map((row) =>
        [row.label, row.value, row.unit].map((s) => s.toLowerCase().replace(/\s+/g, " ")).join("|"),
      )
      .sort(),
  );
}

async function checkVisit(db: Database, practiceId: string, plan: DocumentImportPlan) {
  if (!plan.appointmentId) return;
  const [visit] = await db
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.id, plan.appointmentId),
        eq(appointments.practiceId, practiceId),
        eq(appointments.patientId, plan.patientId),
        eq(appointments.status, "in_exam"),
        isNull(appointments.deletedAt),
      ),
    )
    .for("share")
    .limit(1);
  if (!visit)
    throw new TRPCError({
      code: "CONFLICT",
      message: "Review the active visit again.",
    });
}

export async function reserveOriginal(
  db: Database,
  practiceId: string,
  uploadedBy: string,
  id: string,
  plan: DocumentImportPlan,
) {
  const source = plan.original!;
  const ext = source.mimeType === "application/pdf" ? "pdf" : source.mimeType === "image/png" ? "png" : "jpg";
  return reserveManagedUpload(db, {
    practiceId,
    uploadedBy,
    idempotencyKey: id,
    fileName: "report-" + id + "." + ext,
    mimeType: source.mimeType,
    checksumSha256: source.sha256,
    fileSizeBytes: source.size,
    category: plan.destination === "lab_results" ? "lab-results" : "documents",
    source: plan.destination === "lab_results" ? "lab_report" : "external_record",
    entityType: "patient",
    entityId: plan.patientId,
    patientId: plan.patientId,
    appointmentId: plan.appointmentId,
  });
}

export async function writeReviewedChart(
  ctx: Parameters<typeof createLabResultRecord>[0],
  plan: DocumentImportPlan,
  noteId: string,
  labIds: string[],
) {
  const note = await createPatientChartNote(
    ctx,
    patientNoteCreateInput.parse({
      patientId: plan.patientId,
      operationId: noteId,
      noteType: "general",
      content: documentChartText(plan),
    }),
  );
  const createdIds: string[] = [];
  if (plan.destination === "lab_results") {
    for (let i = 0; i < plan.findings.length; i++) {
      const finding = plan.findings[i]!;
      if (!finding.value) continue;
      const lab = await createLabResultRecord(
        ctx,
        createLabResultInput.parse({
          patientId: plan.patientId,
          appointmentId: plan.appointmentId,
          testName: `${plan.title}: ${finding.label}`,
          resultValue: finding.value,
          unit: finding.unit || undefined,
          status: "completed",
          resultFlag: "unknown",
          operationId: labIds[i]!,
        }),
      );
      createdIds.push(lab.id);
    }
  }
  return { note, createdIds };
}

export const assistantDocumentsRouter = createRouter({
  originals: procedure.input(z.object({ patientId: z.string().uuid() }).strict()).query(({ ctx, input }) =>
    ctx.db
      .select({
        id: files.id,
        name: files.fileName,
        url: files.fileUrl,
        appointmentId: files.appointmentId,
      })
      .from(files)
      .innerJoin(
        patients,
        and(
          eq(patients.id, files.patientId),
          eq(patients.practiceId, ctx.practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .where(
        and(
          eq(files.practiceId, ctx.practiceId),
          eq(files.patientId, input.patientId),
          eq(files.storageStatus, "available"),
          isNull(files.deletedAt),
          sql`${files.category} in ('documents','lab-results')`,
        ),
      )
      .orderBy(desc(files.createdAt))
      .limit(100),
  ),
  reports: procedure
    .input(
      z.object({
        patientId: z.string().uuid(),
        appointmentId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db
        .select({
          result: assistantDocumentDrafts.result,
          url: files.fileUrl,
          enteredAt: files.createdAt,
          appointmentId: files.appointmentId,
        })
        .from(assistantDocumentDrafts)
        .innerJoin(
          files,
          and(
            eq(files.practiceId, ctx.practiceId),
            eq(files.idempotencyKey, assistantDocumentDrafts.id),
            eq(files.patientId, input.patientId),
            eq(files.storageStatus, "available"),
            isNull(files.deletedAt),
            input.appointmentId ? eq(files.appointmentId, input.appointmentId) : undefined,
          ),
        )
        .where(
          and(
            eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
            eq(assistantDocumentDrafts.status, "completed"),
          ),
        )
        .orderBy(desc(files.createdAt))
        .limit(100);
      const current = await publishedReports(ctx.db, ctx.practiceId, input.patientId, input.appointmentId);
      return [
        ...current,
        ...rows.flatMap(({ result, ...row }) => {
          const parsed = reportInfo.safeParse(result);
          return parsed.success && parsed.data.patientId === input.patientId
            ? [{ ...parsed.data, ...row }]
            : [];
        }),
      ]
        .sort((a, b) => b.enteredAt.getTime() - a.enteredAt.getTime())
        .slice(0, 100);
    }),
  active: procedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select({ id: assistantDocumentDrafts.id })
      .from(assistantDocumentDrafts)
      .where(
        and(
          eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
          eq(assistantDocumentDrafts.createdBy, ctx.user.id),
          eq(assistantDocumentDrafts.status, "pending"),
          gt(assistantDocumentDrafts.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(assistantDocumentDrafts.createdAt))
      .limit(1);
    return row ?? null;
  }),
  preview: procedure.input(documentImportPlanSchema).mutation(async ({ ctx, input }) => {
    const [patient] = await ctx.db
      .select(patientSelection)
      .from(patients)
      .innerJoin(
        clients,
        and(
          eq(clients.id, patients.clientId),
          eq(clients.practiceId, ctx.practiceId),
          isNull(clients.deletedAt),
        ),
      )
      .where(
        and(
          eq(patients.id, input.patientId),
          eq(patients.practiceId, ctx.practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .for("share")
      .limit(1);
    if (!patient)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Patient not found.",
      });
    await ctx.db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`assistant-document:${ctx.practiceId}:${ctx.user.id}`}, 0))`,
    );
    await checkVisit(ctx.db, ctx.practiceId, input);
    const payload = {
      patientHash: fingerprint(patient),
      plan: input,
      noteId: randomUUID(),
      labIds: input.findings.map(() => randomUUID()),
    };
    const retired = await ctx.db
      .update(assistantDocumentDrafts)
      .set({ status: "discarded", plan: null })
      .where(
        and(
          eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
          eq(assistantDocumentDrafts.createdBy, ctx.user.id),
          eq(assistantDocumentDrafts.status, "pending"),
        ),
      )
      .returning({ id: assistantDocumentDrafts.id });
    await retireDocumentReservations(
      ctx.db,
      ctx.practiceId,
      retired.map((row) => row.id),
    );
    const [draft] = await ctx.db
      .insert(assistantDocumentDrafts)
      .values({
        practiceId: ctx.practiceId,
        createdBy: ctx.user.id,
        expiresAt: new Date(Date.now() + 86400000),
        plan: payload,
      })
      .returning({ id: assistantDocumentDrafts.id });
    if (!draft) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    await ctx.db.insert(auditLog).values({
      practiceId: ctx.practiceId,
      userId: ctx.user.id,
      entityType: "assistant_document",
      entityId: draft.id,
      action: "previewed",
      changes: {},
    });
    return { id: draft.id, patient };
  }),
  get: procedure.input(idInput).query(async ({ ctx, input }) => {
    const [draft] = await ctx.db
      .select()
      .from(assistantDocumentDrafts)
      .where(
        and(
          eq(assistantDocumentDrafts.id, input.id),
          eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
          eq(assistantDocumentDrafts.createdBy, ctx.user.id),
        ),
      )
      .limit(1);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND" });
    if (draft.status === "completed")
      return {
        status: "completed" as const,
        result: draft.result as {
          patientId: string;
          noteId: string;
          labIds: string[];
        },
      };
    if (draft.status !== "pending" || draft.expiresAt <= new Date()) return { status: "expired" as const };
    const { plan, patientHash } = storedPlan.parse(draft.plan);
    const [patient] = await ctx.db
      .select(patientSelection)
      .from(patients)
      .innerJoin(
        clients,
        and(
          eq(clients.id, patients.clientId),
          eq(clients.practiceId, ctx.practiceId),
          isNull(clients.deletedAt),
        ),
      )
      .where(
        and(
          eq(patients.id, plan.patientId),
          eq(patients.practiceId, ctx.practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .limit(1);
    if (!patient) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
    return {
      status: "pending" as const,
      plan,
      patient,
      changed: fingerprint(patient) !== patientHash,
    };
  }),
  discard: procedure.input(idInput).mutation(async ({ ctx, input }) => {
    const [draft] = await ctx.db
      .select()
      .from(assistantDocumentDrafts)
      .where(
        and(
          eq(assistantDocumentDrafts.id, input.id),
          eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
          eq(assistantDocumentDrafts.createdBy, ctx.user.id),
        ),
      )
      .for("update")
      .limit(1);
    if (!draft) throw new TRPCError({ code: "NOT_FOUND" });
    if (draft.status === "completed") return { status: "completed" as const };
    await ctx.db
      .update(assistantDocumentDrafts)
      .set({ status: "discarded", plan: null })
      .where(eq(assistantDocumentDrafts.id, draft.id));
    await retireDocumentReservations(ctx.db, ctx.practiceId, [draft.id]);
    return { status: "discarded" as const };
  }),
  reserve: procedure
    .input(idInput.extend({ acknowledgeRepeat: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const [row] = await ctx.db
        .select()
        .from(assistantDocumentDrafts)
        .where(
          and(
            eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
            eq(assistantDocumentDrafts.createdBy, ctx.user.id),
            eq(assistantDocumentDrafts.id, input.id),
          ),
        )
        .for("update")
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      if (row.status === "completed") return "completed" as const;
      if (row.status !== "pending" || row.expiresAt <= new Date()) throw new TRPCError({ code: "CONFLICT" });
      const { plan } = storedPlan.parse(row.plan);
      if (!plan.original) throw new TRPCError({ code: "BAD_REQUEST" });
      await checkVisit(ctx.db, ctx.practiceId, plan);
      const digest = plan.original.sha256;
      await ctx.db.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${ctx.practiceId + digest}, 0))`,
      );
      const [same] = await ctx.db
        .select({ key: files.idempotencyKey })
        .from(files)
        .where(
          and(
            eq(files.practiceId, ctx.practiceId),
            eq(files.checksumSha256, digest),
            isNull(files.deletedAt),
          ),
        )
        .limit(1);
      if (same && same.key !== row.id) return "duplicate" as const;
      if (!input.acknowledgeRepeat && hasDocumentValues(plan)) {
        const [similar] = await ctx.db
          .select({ id: assistantDocumentDrafts.id })
          .from(assistantDocumentDrafts)
          .where(
            and(
              eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
              eq(assistantDocumentDrafts.status, "completed"),
              sql`${assistantDocumentDrafts.result}->>'patientId' = ${plan.patientId} and ${assistantDocumentDrafts.result}->>'signature' = ${signature(plan)}`,
            ),
          )
          .limit(1);
        if (
          similar ||
          (await publishedReports(ctx.db, ctx.practiceId, plan.patientId, undefined, signature(plan))).length
        )
          return "repeat" as const;
      }
      await reserveOriginal(ctx.db, ctx.practiceId, ctx.user.id, row.id, plan);
      return "reserved" as const;
    }),
  confirm: procedure
    .input(
      idInput.extend({
        bytes: z.string().max(ASSISTANT_BASE64_MAX).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [draft] = await ctx.db
        .select()
        .from(assistantDocumentDrafts)
        .where(
          and(
            eq(assistantDocumentDrafts.id, input.id),
            eq(assistantDocumentDrafts.practiceId, ctx.practiceId),
            eq(assistantDocumentDrafts.createdBy, ctx.user.id),
          ),
        )
        .for("update")
        .limit(1);
      if (!draft) throw new TRPCError({ code: "NOT_FOUND" });
      if (draft.status === "completed")
        return {
          ...(draft.result as {
            patientId: string;
            noteId: string;
            labIds: string[];
          }),
          replay: true,
        };
      if (draft.status !== "pending" || draft.expiresAt <= new Date())
        throw new TRPCError({
          code: "CONFLICT",
          message: "Review expired; please review again.",
        });
      const { plan, noteId, labIds, patientHash } = storedPlan.parse(draft.plan);
      const [patient] = await ctx.db
        .select(patientSelection)
        .from(patients)
        .innerJoin(
          clients,
          and(
            eq(clients.id, patients.clientId),
            eq(clients.practiceId, ctx.practiceId),
            isNull(clients.deletedAt),
          ),
        )
        .where(
          and(
            eq(patients.id, plan.patientId),
            eq(patients.practiceId, ctx.practiceId),
            isNull(patients.deletedAt),
          ),
        )
        .for("share")
        .limit(1);
      if (!patient || fingerprint(patient) !== patientHash)
        throw new TRPCError({
          code: "CONFLICT",
          message: "Patient details changed. Review again.",
        });
      await checkVisit(ctx.db, ctx.practiceId, plan);
      let original: Buffer | undefined;
      if (plan.original) {
        const [reserved] = await ctx.db
          .select({ id: files.id })
          .from(files)
          .where(
            and(
              eq(files.practiceId, ctx.practiceId),
              eq(files.idempotencyKey, draft.id),
              eq(files.uploadedBy, ctx.user.id),
              eq(files.patientId, plan.patientId),
              isNull(files.deletedAt),
            ),
          )
          .for("update")
          .limit(1);
        if (!reserved || !input.bytes) throw new TRPCError({ code: "BAD_REQUEST" });
        original = Buffer.from(
          decodeAssistantFile({
            mimeType: plan.original.mimeType,
            data: input.bytes,
          }),
        );
        if (
          original.length !== plan.original.size ||
          createHash("sha256").update(original).digest("hex") !== plan.original.sha256
        )
          throw new TRPCError({
            code: "CONFLICT",
            message: "Select the original file.",
          });
      }
      const { note, createdIds } = await writeReviewedChart(ctx, plan, noteId, labIds);
      let report;
      if (original) {
        const reservation = await reserveOriginal(ctx.db, ctx.practiceId, ctx.user.id, draft.id, plan);
        const put = await putAndVerifyManagedUpload({
          reservation,
          body: original,
        });
        if (
          put.status !== "verified" ||
          !(await finalizeManagedUploadManifest(ctx.db, reservation, put.evidence))
        )
          throw new TRPCError({
            code: "CONFLICT",
            message: "Retry original upload.",
          });
        report = reportInfo.parse({
          fileId: reservation.id,
          patientId: plan.patientId,
          labIds: createdIds,
          sourceDate: plan.sourceDate,
          title: plan.title,
          signature: signature(plan),
          references: plan.findings
            .filter((f) => f.value)
            .map(({ label, reference }) => ({ label, reference })),
        });
      }
      const result = {
        ...report,
        patientId: plan.patientId,
        noteId: note.id,
        labIds: createdIds,
      };
      await ctx.db
        .update(assistantDocumentDrafts)
        .set({ status: "completed", plan: null, result })
        .where(eq(assistantDocumentDrafts.id, draft.id));
      await ctx.db.insert(auditLog).values({
        practiceId: ctx.practiceId,
        userId: ctx.user.id,
        entityType: "assistant_document",
        entityId: draft.id,
        action: "confirmed",
        changes: {},
      });
      return { ...result, replay: false };
    }),
});
