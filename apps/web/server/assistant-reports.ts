import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  clinicalNotes,
  patients,
  files,
  assistantOperations as ops,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { withSystem } from "@/lib/tenant-db";
import { z } from "zod";
import { documentKinds } from "@/lib/assistant/import-command";
export const reportInfo = z.object({
  fileId: z.string().uuid().nullable(),
  noteId: z.string().uuid().optional(),
  patientId: z.string().uuid(),
  appointmentId: z.string().uuid().nullable().optional(),
  labIds: z.array(z.string().uuid()),
  sourceDate: z.string(),
  summary: z.string().max(600).optional(),
  title: z.string(),
  signature: z.string(),
  references: z.array(z.object({ label: z.string(), reference: z.string() })),
});

// Staff in the same clinic can see committed chart reports, never another
// clinician's workspace. Narrow the system read to completed receipts linked
// to an active chart note. Restore the caller's tenant scope before returning
// from the savepoint (rollback restores it automatically on error).
export async function publishedReports(
  db: Database,
  practiceId: string,
  patientId: string,
  appointmentId?: string,
  signature?: string,
) {
  return withSystem(db, async (tx) => {
    const rows = await tx
      .select({
        result: ops.result,
        enteredAt: ops.completedAt,
        url: files.fileUrl,
      })
      .from(ops)
      .innerJoin(
        clinicalNotes,
        and(
          eq(clinicalNotes.id, ops.entityId),
          eq(clinicalNotes.practiceId, practiceId),
          eq(clinicalNotes.patientId, patientId),
          eq(clinicalNotes.isChartNote, true),
          isNull(clinicalNotes.deletedAt),
        ),
      )
      .innerJoin(
        patients,
        and(
          eq(patients.id, clinicalNotes.patientId),
          eq(patients.practiceId, practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .leftJoin(
        files,
        and(
          eq(files.practiceId, practiceId),
          eq(files.patientId, patientId),
          eq(files.storageStatus, "available"),
          isNull(files.deletedAt),
          sql`${files.id}::text = ${ops.result}->>'fileId'`,
        ),
      )
      .where(
        and(
          eq(ops.practiceId, practiceId),
          eq(ops.status, "completed"),
          eq(ops.entityType, "chart_note"),
          inArray(ops.operationType, [...documentKinds]),
          eq(ops.sequence, 1),
          sql`${ops.result}->>'patientId' = ${patientId}`,
          appointmentId
            ? sql`${ops.result}->>'appointmentId' = ${appointmentId}`
            : undefined,
          signature
            ? sql`${ops.result}->>'signature' = ${signature}`
            : undefined,
        ),
      )
      .orderBy(desc(ops.completedAt))
      .limit(signature ? 1 : 100);
    await tx.execute(sql`select set_config('app.rls_bypass','off',true)`);
    return rows.flatMap((row) => {
      const parsed = reportInfo.safeParse(row.result);
      return parsed.success && row.enteredAt
        ? [
            {
              ...parsed.data,
              enteredAt: row.enteredAt,
              url: row.url,
              appointmentId: parsed.data.appointmentId ?? null,
            },
          ]
        : [];
    });
  });
}
