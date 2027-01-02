import { createHash } from "node:crypto";
import { eq, and, isNull } from "drizzle-orm";
import { appointments, visitCloseouts } from "@openpims/db";
import { TRPCError } from "@trpc/server";
import type { Clinical } from "@/lib/assistant/clinical";
import type { TRPCContext } from "./trpc";
import { recordsRouter } from "./routers/records";
import { encountersRouter } from "./routers/encounters";
function changed(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message: "Review the current visit again.",
  });
}
export async function inspectClinical(
  ctx: TRPCContext,
  scope: string,
  c: Clinical,
) {
  const { appointmentId, patientId } = c;
  const [visit] = await ctx.db
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.practiceId, scope),
        eq(appointments.id, appointmentId),
        eq(appointments.patientId, patientId),
        eq(appointments.status, "in_exam"),
      ),
    )
    .for("update");
  if (!visit) changed();
  const [closeout] = await ctx.db
    .select({
      revision: visitCloseouts.revision,
      status: visitCloseouts.status,
    })
    .from(visitCloseouts)
    .where(
      and(
        eq(visitCloseouts.practiceId, scope),
        eq(visitCloseouts.appointmentId, appointmentId),
        isNull(visitCloseouts.deletedAt),
      ),
    )
    .for("share");
  if (closeout && closeout.status !== "draft") changed();
  const closeoutRevision = closeout?.revision ?? 0;
  const records = recordsRouter.createCaller(ctx);
  const reconciliation = await encountersRouter
    .createCaller(ctx)
    .getVisitReconciliation({ appointmentId });
  const blockers = reconciliation.items
    .filter((item) => item.status === "unresolved" || !item.chargeLinkActive)
    .map((i) => ({ id: i.id, label: i.sourceLabel, status: i.status }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (c.kind === "prescription.create") {
    const safety = await records.checkPrescriptionSafety({
      patientId,
      medicationName: c.medicationName,
    });
    return { closeoutRevision, blockers, warnings: safety.warnings };
  }
  const draft = await records.getSoapDraft({ appointmentId, patientId });
  if (draft?.id !== c.noteId || (draft?.revision ?? 0) !== c.expectedRevision)
    changed();
  return {
    closeoutRevision,
    blockers,
    warnings: [],
    previous: draft
      ? {
          subjective: draft.subjective,
          objective: draft.objective,
          assessment: draft.assessment,
          plan: draft.plan,
        }
      : undefined,
  };
}
export async function commitClinical(
  ctx: TRPCContext,
  c: Clinical,
  operationId: string,
  warnings: readonly unknown[],
) {
  const records = recordsRouter.createCaller(ctx);

  const { patientId, appointmentId } = c;
  if (c.kind === "prescription.create") {
    const { kind: _, ...rx } = c;
    const saved = await records.createPrescription({
      ...rx,
      operationId,
      acknowledgeSafetyWarnings: warnings.length > 0,
      expectedWarningsHash: createHash("sha256")
        .update(JSON.stringify(warnings))
        .digest("hex"),
    });
    if (
      saved.patientId !== patientId ||
      saved.appointmentId !== appointmentId ||
      saved.operationId !== operationId ||
      saved.productId
    )
      changed();
    return {
      entityType: "prescription",
      entityId: saved.id,
      result: { patientId, appointmentId, prescriptionId: saved.id },
    };
  }
  const { kind: _, ...input } = c;
  const result = await records.saveSoapDraft(input);
  if (result.outcome !== "saved") changed();
  const current = await records.getSoapDraft({ patientId, appointmentId });
  if (
    !current ||
    current.id !== result.draft.id ||
    current.revision !== result.draft.revision
  )
    changed();
  return {
    entityType: "soap_draft",
    entityId: current.id,
    result: {
      patientId,
      appointmentId,
      noteId: current.id,
      revision: current.revision,
    },
  };
}
