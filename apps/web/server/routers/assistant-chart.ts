import { createHash } from "node:crypto";
import { reserveManagedUpload } from "@/lib/managed-file-upload";
import type { DocumentImportPlan } from "@/lib/assistant/document-import";
import type { Database } from "@openpims/db/client";
import { documentChartText, labAppointmentId } from "@/lib/assistant/document-import";
import {
  createPatientChartNote,
  patientNoteCreateInput,
} from "./patient-notes";
import { createLabResultInput, createLabResultRecord } from "./records";

export const fingerprint = (patient: unknown) =>
  createHash("sha256").update(JSON.stringify(patient)).digest("hex");

export function signature(plan: DocumentImportPlan) {
  return fingerprint(
    plan.findings
      .filter((row) => row.value)
      .map((row) =>
        [row.label, row.value, row.unit]
          .map((s) => s.toLowerCase().replace(/\s+/g, " "))
          .join("|"),
      )
      .sort(),
  );
}

export async function reserveOriginal(
  db: Database,
  practiceId: string,
  uploadedBy: string,
  id: string,
  plan: DocumentImportPlan,
) {
  const source = plan.original!;
  const ext =
    source.mimeType === "application/pdf"
      ? "pdf"
      : source.mimeType === "image/png"
        ? "png"
        : "jpg";
  return reserveManagedUpload(db, {
    practiceId,
    uploadedBy,
    idempotencyKey: id,
    fileName: "report-" + id + "." + ext,
    mimeType: source.mimeType,
    checksumSha256: source.sha256,
    fileSizeBytes: source.size,
    category: plan.destination === "lab_results" ? "lab-results" : "documents",
    source:
      plan.destination === "lab_results" ? "lab_report" : "external_record",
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
          appointmentId: labAppointmentId(plan),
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
