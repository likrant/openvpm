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
import { documentChartText, labAppointmentId } from "@/lib/assistant/document-import";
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

type Proof = z.infer<typeof proof>;
type Command = Clinical | ImportCommand;
type Recovery = {
  db: Database;
  operation: Operation;
  practiceId: string;
  ids: { clientId: string; patientId: string; appointmentId?: string };
  receipt: Proof | null;
};

// Resolve only durable identifiers from the original transaction. No native writes.
export async function recoverNative(
  db: Database,
  task: Task,
  operation: Operation,
  command: Command,
  uploadKey?: string,
) {
  const { practiceId, threadId } = task;
  const [event] = await db
    .select({ payload: assistantEvents.payload })
    .from(assistantEvents)
    .where(
      and(
        eq(assistantEvents.practiceId, practiceId),
        eq(assistantEvents.threadId, threadId),
        eq(assistantEvents.taskId, task.id),
        eq(assistantEvents.taskRevision, task.revision),
        eq(assistantEvents.actorId, operation.executedBy),
        eq(assistantEvents.eventType, "task.completed"),
      ),
    )
    .orderBy(desc(assistantEvents.sequence))
    .limit(1);
  const parsed = proof.safeParse(event?.payload);
  if (event && !parsed.success) return;
  const receipt = parsed.success ? parsed.data : null;
  if (
    receipt &&
    (receipt.key !== operation.idempotencyKey ||
      receipt.hash !== operation.requestHash ||
      (operation.entityId && receipt.entityId !== operation.entityId))
  )
    return;

  const ids = await approvedPatient(db, task, command);
  if (!ids) return;
  const context = { db, practiceId, ids, operation, receipt };
  if (isImport(command)) return recoverDocument(context, command, uploadKey);
  if (command.kind === "prescription.create") return recoverPrescription(context, command);
  return recoverDraft(context, command);
}
async function approvedPatient(db: Database, { practiceId, validation }: Task, command: Command) {
  const target = isImport(command) ? command.plan : command;
  const { patientId, appointmentId } = target;
  const [patient] = await db
    .select({ clientId: patients.clientId })
    .from(patients)
    .where(and(eq(patients.id, patientId), eq(patients.practiceId, practiceId), isNull(patients.deletedAt)))
    .for("share");
  const approved = z
    .object({
      matching: z.object({ clientId: z.string(), patientId: z.string() }),
    })
    .safeParse(validation);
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

  return ids;
}
async function recoverDocument(ctx: Recovery, command: ImportCommand, uploadKey?: string) {
  const { db, practiceId, ids, operation, receipt } = ctx;
  const { patientId, appointmentId } = ids;
  if (
    !receipt ||
    receipt.entityId !== operation.idempotencyKey ||
    !receipt.labIds ||
    receipt.fileId === undefined
  )
    return;
  const [note] = await db
    .select()
    .from(clinicalNotes)
    .where(
      and(
        eq(clinicalNotes.practiceId, practiceId),
        eq(clinicalNotes.id, receipt.entityId),
        eq(clinicalNotes.patientId, patientId),
        eq(clinicalNotes.authorId, operation.executedBy),
        eq(clinicalNotes.isChartNote, true),
        isNull(clinicalNotes.deletedAt),
      ),
    )
    .for("share");
  if (!note || note.content !== documentChartText(command.plan).trim()) return;

  if (!(await matchingLabs(ctx, command, receipt.labIds))) return;
  if (command.use.disposition === "extract_only" ? receipt.fileId !== null : !receipt.fileId) return;
  if (receipt.fileId) {
    const [file] = await db
      .select()
      .from(files)
      .where(
        and(
          eq(files.id, receipt.fileId),
          eq(files.patientId, patientId),
          eq(files.practiceId, practiceId),
          eq(files.storageStatus, "available"),
          isNull(files.deletedAt),
        ),
      )
      .for("share");
    if (
      !file ||
      (appointmentId && file.appointmentId && file.appointmentId !== appointmentId) ||
      (command.use.disposition === "attach" && (!uploadKey || file.idempotencyKey !== uploadKey)) ||
      (command.use.disposition === "reference" && file.id !== command.use.fileId) ||
      !(await verifyOriginal(file.fileKey, file.fileSizeBytes, file.checksumSha256))
    )
      return;
  }
  return { ids, verified: chartReceipt(command.plan, note.id, receipt.labIds, receipt.fileId) };
}
async function matchingLabs(
  { db, practiceId, ids: { patientId }, operation }: Recovery,
  command: ImportCommand,
  labIds: string[],
) {
  const rows = command.kind === "laboratory.import" ? command.plan.findings.filter((f) => f.value) : [];
  if (rows.length !== labIds.length) return;
  if (rows.length) {
    const labs = await db
      .select()
      .from(labResults)
      .where(
        and(
          eq(labResults.practiceId, practiceId),
          eq(labResults.patientId, patientId),
          inArray(labResults.id, labIds),
          isNull(labResults.deletedAt),
        ),
      )
      .for("share");
    if (labs.length !== rows.length) return;
    const byId = new Map(labs.map((lab) => [lab.id, lab]));
    for (const [i, row] of rows.entries()) {
      const lab = byId.get(labIds[i]!);
      if (
        !lab ||
        lab.orderedBy !== operation.executedBy ||
        lab.status !== "completed" ||
        lab.appointmentId !== (labAppointmentId(command.plan) ?? null) ||
        lab.testName !== command.plan.title + ": " + row.label ||
        lab.resultValue !== row.value ||
        (lab.unit ?? "") !== row.unit
      )
        return;
    }
  }

  return true;
}
async function recoverPrescription(
  { db, practiceId, ids, operation, receipt }: Recovery,
  command: Extract<Clinical, { kind: "prescription.create" }>,
) {
  const { patientId, appointmentId } = ids;
  const [rx] = await db
    .select()
    .from(prescriptions)
    .where(
      and(
        eq(prescriptions.practiceId, practiceId),
        eq(prescriptions.patientId, patientId),
        eq(prescriptions.appointmentId, command.appointmentId),
        eq(prescriptions.operationId, operation.idempotencyKey),
        eq(prescriptions.prescribedBy, operation.executedBy),
        isNull(prescriptions.deletedAt),
      ),
    )
    .for("share");
  if (
    !rx ||
    ((receipt?.entityId ?? operation.entityId) && rx.id !== (receipt?.entityId ?? operation.entityId)) ||
    rx.productId ||
    rx.quantity !== null ||
    rx.medicationName !== command.medicationName ||
    rx.dosage !== command.dosage ||
    rx.frequency !== command.frequency ||
    rx.startDate !== command.startDate ||
    rx.endDate !== (command.endDate ?? null) ||
    (rx.instructions ?? "") !== (command.instructions ?? "")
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
async function recoverDraft(
  { db, practiceId, ids, receipt }: Recovery,
  command: Exclude<Clinical, { kind: "prescription.create" }>,
) {
  const { patientId, appointmentId } = ids;
  if (!receipt || !receipt.revision || (command.noteId && receipt.entityId !== command.noteId)) return;
  const [note] = await db
    .select()
    .from(soapNotes)
    .where(
      and(
        eq(soapNotes.id, receipt.entityId),
        eq(soapNotes.practiceId, practiceId),
        eq(soapNotes.patientId, patientId),
        eq(soapNotes.appointmentId, command.appointmentId),
        eq(soapNotes.status, "draft"),
        eq(soapNotes.revision, receipt.revision),
        isNull(soapNotes.deletedAt),
      ),
    )
    .for("share");
  const expected = normalizeSoapSections(command);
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
