import { and, eq, isNull, inArray, desc } from "drizzle-orm";
import { z } from "zod";
import {
  assistantEvents,
  patients,
  appointments,
  soapNotes,
  prescriptions,
  clinicalNotes,
  labResults,
  files,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { normalizeSoapSections } from "@/lib/records/soap-lifecycle";
import { sections, type Clinical } from "@/lib/assistant/clinical";
import { isImport, type ImportCommand } from "@/lib/assistant/import-command";
import { documentChartText } from "@/lib/assistant/document-import";
import { chartReceipt, verifyOriginal } from "./assistant-import";
import type { Task, Operation } from "./routers/assistant-tickets";

const proof = z.object({
  key: z.string().uuid(),
  hash: z.string(),
  entityId: z.string().uuid(),
  revision: z.number().optional(),
  fileId: z.string().uuid().nullable().optional(),
  labIds: z.array(z.string().uuid()).optional(),
});

// Resolve only durable identifiers from the original transaction. No native writes.
export async function recoverNative(
  db: Database,
  t: Task,
  op: Operation,
  c: Clinical | ImportCommand,
  uploadKey?: string,
) {
  const { practiceId, threadId } = t;
  const [event] = await db
    .select({ payload: assistantEvents.payload })
    .from(assistantEvents)
    .where(
      and(
        eq(assistantEvents.practiceId, practiceId),
        eq(assistantEvents.threadId, threadId),
        eq(assistantEvents.taskId, t.id),
        eq(assistantEvents.taskRevision, t.revision),
        eq(assistantEvents.actorId, op.executedBy),
        eq(assistantEvents.eventType, "task.completed"),
      ),
    )
    .orderBy(desc(assistantEvents.sequence))
    .limit(1);
  const parsed = proof.safeParse(event?.payload);
  const p = parsed.success ? parsed.data : null;
  if (
    p &&
    (p.key !== op.idempotencyKey ||
      p.hash !== op.requestHash ||
      (op.entityId && p.entityId !== op.entityId))
  )
    return;
  const target = isImport(c) ? c.plan : c;
  const { patientId, appointmentId } = target;
  const [patient] = await db
    .select({ clientId: patients.clientId })
    .from(patients)
    .where(
      and(
        eq(patients.id, patientId),
        eq(patients.practiceId, practiceId),
        isNull(patients.deletedAt),
      ),
    )
    .for("share");
  const approved = z
    .object({
      matching: z.object({ clientId: z.string(), patientId: z.string() }),
    })
    .safeParse(t.validation);
  if (
    !patient ||
    !approved.success ||
    approved.data.matching.patientId !== patientId ||
    approved.data.matching.clientId !== patient.clientId
  )
    return;
  const ids = { patientId, appointmentId, clientId: patient.clientId };
  if (appointmentId) {
    const [visit] = await db
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        and(
          eq(appointments.practiceId, practiceId),
          eq(appointments.id, appointmentId),
          eq(appointments.patientId, patientId),
          eq(appointments.clientId, ids.clientId),
          isNull(appointments.deletedAt),
        ),
      )
      .for("share");
    if (!visit) return;
  }
  if (isImport(c)) {
    if (
      !p ||
      p.entityId !== op.idempotencyKey ||
      !p.labIds ||
      p.fileId === undefined
    )
      return;
    const [note] = await db
      .select()
      .from(clinicalNotes)
      .where(
        and(
          eq(clinicalNotes.practiceId, practiceId),
          eq(clinicalNotes.id, p.entityId),
          eq(clinicalNotes.patientId, patientId),
          eq(clinicalNotes.authorId, op.executedBy),
          eq(clinicalNotes.isChartNote, true),
          isNull(clinicalNotes.deletedAt),
        ),
      )
      .for("share");
    if (!note || note.content !== documentChartText(c.plan).trim()) return;
    const rows =
      c.kind === "laboratory.import"
        ? c.plan.findings.filter((f) => f.value)
        : [];
    if (rows.length !== p.labIds.length) return;
    if (rows.length) {
      const labs = await db
        .select()
        .from(labResults)
        .where(
          and(
            eq(labResults.practiceId, practiceId),
            eq(labResults.patientId, patientId),
            inArray(labResults.id, p.labIds),
            isNull(labResults.deletedAt),
          ),
        )
        .for("share");
      if (labs.length !== rows.length) return;
      for (const [i, row] of rows.entries()) {
        const lab = labs.find((l) => l.id === p.labIds?.[i]);
        if (
          !lab ||
          lab.orderedBy !== op.executedBy ||
          lab.appointmentId !== (appointmentId ?? null) ||
          lab.testName !== c.plan.title + ": " + row.label ||
          lab.resultValue !== row.value ||
          (lab.unit ?? "") !== row.unit
        )
          return;
      }
    }
    if (c.use.disposition === "extract_only" ? p.fileId !== null : !p.fileId)
      return;
    if (p.fileId) {
      const [file] = await db
        .select()
        .from(files)
        .where(
          and(
            eq(files.id, p.fileId),
            eq(files.patientId, patientId),
            eq(files.practiceId, practiceId),
            eq(files.storageStatus, "available"),
            isNull(files.deletedAt),
          ),
        )
        .for("share");
      if (
        !file ||
        (c.use.disposition === "attach" &&
          (!uploadKey || file.idempotencyKey !== uploadKey)) ||
        (c.use.disposition === "reference" && file.id !== c.use.fileId) ||
        !(await verifyOriginal(
          file.fileKey,
          file.fileSizeBytes,
          file.checksumSha256,
        ))
      )
        return;
    }
    return { ids, verified: chartReceipt(c.plan, note.id, p.labIds, p.fileId) };
  }
  if (c.kind === "prescription.create") {
    const [rx] = await db
      .select()
      .from(prescriptions)
      .where(
        and(
          eq(prescriptions.practiceId, practiceId),
          eq(prescriptions.patientId, patientId),
          eq(prescriptions.appointmentId, c.appointmentId),
          eq(prescriptions.operationId, op.idempotencyKey),
          eq(prescriptions.prescribedBy, op.executedBy),
          isNull(prescriptions.deletedAt),
        ),
      )
      .for("share");
    if (
      !rx ||
      ((p?.entityId ?? op.entityId) &&
        rx.id !== (p?.entityId ?? op.entityId)) ||
      rx.productId ||
      rx.quantity !== null ||
      rx.medicationName !== c.medicationName ||
      rx.dosage !== c.dosage ||
      rx.frequency !== c.frequency ||
      rx.startDate !== c.startDate ||
      rx.endDate !== (c.endDate ?? null) ||
      (rx.instructions ?? "") !== (c.instructions ?? "")
    )
      return;
    return {
      ids,
      verified: {
        entityType: "prescription",
        entityId: rx.id,
        result: { patientId, appointmentId, prescriptionId: rx.id },
      },
    };
  }
  if (!p || !p.revision || (c.noteId && p.entityId !== c.noteId)) return;
  const [note] = await db
    .select()
    .from(soapNotes)
    .where(
      and(
        eq(soapNotes.id, p.entityId),
        eq(soapNotes.practiceId, practiceId),
        eq(soapNotes.patientId, patientId),
        eq(soapNotes.appointmentId, c.appointmentId),
        eq(soapNotes.status, "draft"),
        eq(soapNotes.revision, p.revision),
        isNull(soapNotes.deletedAt),
      ),
    )
    .for("share");
  const expected = normalizeSoapSections(c);
  if (!note || sections.some((k) => note[k] !== expected[k])) return;
  return {
    ids,
    verified: {
      entityType: "soap_draft",
      entityId: note.id,
      result: {
        patientId,
        appointmentId,
        noteId: note.id,
        revision: note.revision,
      },
    },
  };
}
