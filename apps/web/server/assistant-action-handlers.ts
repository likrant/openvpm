import { soapCommand, prescriptionCommand } from "@/lib/assistant/clinical";
import { importCommand } from "@/lib/assistant/import-command";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { clients, patients, appointments } from "@openpims/db";
import { appointmentsRouter } from "./routers/appointments";
import { takeAppointmentSchedulingLock } from "@/lib/scheduling/location";
import { canTransitionAppointmentStatus } from "@/lib/scheduling/appointment-status";
import type { TRPCContext } from "./trpc";
import { clientsRouter } from "./routers/clients";
import { patientsRouter } from "./routers/patients";
import type { Database } from "@openpims/db/client";
import { clientCreateInput, createClientRecord } from "./routers/clients";
import { patientCreateInput, createPatientRecord } from "./routers/patients";
import {
  lookupClients,
  lookupPatients,
} from "./routers/assistant-registration";
import { lockRegistration } from "@/lib/assistant/registration-lock";
import { TRPCError } from "@trpc/server";

type Context = Parameters<typeof createClientRecord>[0] & TRPCContext;
const uuid = z.string().uuid();
// Only reviewed fields reach native validators. Model evidence is never a command.
export const command = z.discriminatedUnion("kind", [
  importCommand,
  soapCommand,
  prescriptionCommand,
  z
    .object({
      kind: z.literal("client.update"),
      clientId: uuid,
      values: clientCreateInput
        .pick({ firstName: true, lastName: true, phone: true })
        .partial()
        .strict()
        .refine((v) => !!(v.firstName || v.lastName || v.phone)),
    })
    .strict(),
  z
    .object({
      kind: z.literal("patient.update"),
      patientId: uuid,
      values: patientCreateInput
        .pick({ name: true, breed: true, species: true })
        .partial()
        .strict()
        .refine((v) => !!(v.name || v.species || v.breed)),
    })
    .strict(),
  z
    .object({
      kind: z.literal("appointment.create"),
      patientId: uuid,
      locationId: uuid,
      date: z.string().date(),
      durationMinutes: z.number().int().positive(),
      startTime: z.string().datetime(),
      endTime: z.string().datetime(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("appointment.start"),
      patientId: uuid,
      appointmentId: uuid,
      status: z.enum(["checked_in", "in_exam"]),
    })
    .strict(),
  z.object({ kind: z.literal("client.find"), clientId: uuid }).strict(),
  z.object({ kind: z.literal("patient.find"), patientId: uuid }).strict(),
  z
    .object({
      kind: z.literal("client.create"),
      values: clientCreateInput
        .pick({ firstName: true, lastName: true, phone: true })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("patient.create"),
      values: patientCreateInput
        .pick({
          clientId: true,
          name: true,
          species: true,
          breed: true,
          sex: true,
        })
        .strict(),
    })
    .strict(),
]);
export type Command = z.infer<typeof command>;
export function stale(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message: "Review the current task and its sources again.",
  });
}

async function client(db: Database, scope: string, id: string) {
  const [row] = await db
    .select({
      id: clients.id,
      firstName: clients.firstName,
      lastName: clients.lastName,
      phone: clients.phone,
      version: sql<string>`xmin::text`,
    })
    .from(clients)
    .where(
      and(
        eq(clients.practiceId, scope),
        eq(clients.id, id),
        isNull(clients.deletedAt),
      ),
    )
    .for("share");
  return row ?? stale();
}
async function patient(db: Database, scope: string, id: string) {
  const [row] = await db
    .select({
      id: patients.id,
      clientId: patients.clientId,
      name: patients.name,
      species: patients.species,
      breed: patients.breed,
      sex: patients.sex,
      status: patients.status,
      version: sql<string>`xmin::text`,
    })
    .from(patients)
    .where(
      and(
        eq(patients.practiceId, scope),
        eq(patients.id, id),
        isNull(patients.deletedAt),
      ),
    )
    .for("share");
  return row ?? stale();
}
const ordered = <T extends { id: string }>(rows: T[]) =>
  rows.sort((a, b) => a.id.localeCompare(b.id));

async function visitRecord(db: Database, scope: string, id: string) {
  const [row] = await db
    .select({
      id: appointments.id,
      patientId: appointments.patientId,
      clientId: appointments.clientId,
      locationId: appointments.locationId,
      start: appointments.startTime,
      end: appointments.endTime,
      status: appointments.status,
      version: sql<string>`xmin::text`,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.practiceId, scope),
        eq(appointments.id, id),
        isNull(appointments.deletedAt),
      ),
    )
    .for("share");
  return row ?? stale();
}

// Exhaustive dispatch. Both UIs take the same registration lock before creation.
export async function inspectAction(
  db: Database,
  scope: string,
  c: Command,
  session: TRPCContext["session"],
  boundClient?: string,
) {
  switch (c.kind) {
    case "soap.prepare":
    case "soap.update":
    case "prescription.create":
    case "document.attach":
    case "laboratory.import": {
      const target = "patientId" in c ? c : c.plan;
      const selected = await patient(db, scope, target.patientId);
      const owner = await client(db, scope, selected.clientId);
      if ("patientId" in c && selected.status !== "active") stale();
      const visit = target.appointmentId
        ? await visitRecord(db, scope, target.appointmentId)
        : undefined;
      if (
        visit &&
        (visit.patientId !== selected.id ||
          visit.clientId !== owner.id ||
          visit.status !== "in_exam")
      )
        stale();
      return { selected, owner, visit, matches: [] };
    }
    case "appointment.create":
    case "appointment.start": {
      await takeAppointmentSchedulingLock(db, scope);
      const native = appointmentsRouter.createCaller({ db, session });
      const selected = await patient(db, scope, c.patientId);
      const owner = await client(db, scope, selected.clientId);
      if (selected.status !== "active") stale();
      const { timezone } = await native.calendarSettings();
      if (c.kind === "appointment.create") {
        const location = (await native.listLocations()).find(
          (l) => l.id === c.locationId,
        );
        if (!location || Date.parse(c.startTime) <= Date.now()) stale();
        const slots = await native.availableSlots({
          date: c.date,
          durationMinutes: c.durationMinutes,
          locationId: c.locationId,
        });
        if (
          !slots.some(
            (s) =>
              s.start.toISOString() === c.startTime &&
              s.end.toISOString() === c.endTime,
          )
        )
          stale();
        return {
          owner,
          selected,
          timezone,
          location: location.name,
          matches: [],
        };
      }
      const visit = await visitRecord(db, scope, c.appointmentId);
      if (
        visit.patientId !== selected.id ||
        visit.clientId !== owner.id ||
        visit.status === c.status ||
        !canTransitionAppointmentStatus(visit.status, c.status)
      )
        stale();
      return { owner, selected, visit, timezone, matches: [] };
    }
    case "client.update": {
      await lockRegistration(db, scope);
      const owner = await client(db, scope, c.clientId);
      const name =
        (c.values.firstName ?? owner.firstName) +
        " " +
        (c.values.lastName ?? owner.lastName);
      const matches = ordered(
        await lookupClients(
          db,
          scope,
          name,
          c.values.phone ?? owner.phone ?? "",
        ),
      ).filter((r) => r.id !== owner.id);
      return { owner, matches };
    }
    case "patient.update": {
      await lockRegistration(db, scope);
      const selected = await patient(db, scope, c.patientId);
      const owner = await client(db, scope, selected.clientId);
      const matches = ordered(
        await lookupPatients(db, scope, c.values.name ?? selected.name),
      ).filter((r) => r.id !== selected.id);
      return { owner, selected, matches };
    }
    case "client.find":
      return { owner: await client(db, scope, c.clientId), matches: [] };
    case "patient.find": {
      const selected = await patient(db, scope, c.patientId);
      return {
        selected,
        owner: await client(db, scope, selected.clientId),
        matches: [],
      };
    }
    case "client.create": {
      await lockRegistration(db, scope);
      const { firstName, lastName, phone } = c.values;
      const matches = ordered(
        await lookupClients(db, scope, firstName + " " + lastName, phone),
      );
      return { matches };
    }
    case "patient.create": {
      if (boundClient && boundClient !== c.values.clientId) stale();
      await lockRegistration(db, scope);
      const owner = await client(db, scope, c.values.clientId);
      const matches = ordered(await lookupPatients(db, scope, c.values.name));
      return { owner, matches };
    }
  }
}

export async function executeAction(ctx: Context, c: Command) {
  switch (c.kind) {
    case "soap.prepare":
    case "soap.update":
    case "prescription.create":
    case "document.attach":
    case "laboratory.import":
      return stale();
    case "client.update":
      return (
        await clientsRouter
          .createCaller(ctx)
          .update({ id: c.clientId, ...c.values })
      ).id;
    case "patient.update":
      return (
        await patientsRouter
          .createCaller(ctx)
          .update({ id: c.patientId, ...c.values })
      ).id;
    case "appointment.create":
      return (
        await appointmentsRouter.createCaller(ctx).create({
          patientId: c.patientId,
          startTime: c.startTime,
          endTime: c.endTime,
          locationId: c.locationId,
        })
      ).id;
    case "appointment.start":
      return (
        await appointmentsRouter
          .createCaller(ctx)
          .updateStatus({ id: c.appointmentId, status: c.status })
      ).id;
    case "client.find":
      return c.clientId;
    case "patient.find":
      return c.patientId;
    case "client.create":
      return (await createClientRecord(ctx, clientCreateInput.parse(c.values)))
        .id;
    case "patient.create":
      return (
        await createPatientRecord(ctx, patientCreateInput.parse(c.values))
      ).id;
  }
}

// Verify only the server-returned identity. A native form redirect or a matching
// name/phone cannot prove that a particular operation succeeded.
export async function verifyResult(
  db: Database,
  scope: string,
  c: Command,
  id: string,
) {
  switch (c.kind) {
    case "soap.prepare":
    case "soap.update":
    case "prescription.create":
    case "document.attach":
    case "laboratory.import":
      return stale();
    case "appointment.create":
    case "appointment.start": {
      const visit = await visitRecord(db, scope, id);
      const selected = await patient(db, scope, c.patientId);
      if (
        visit.patientId !== selected.id ||
        visit.clientId !== selected.clientId
      )
        stale();
      if (
        c.kind === "appointment.create"
          ? visit.locationId !== c.locationId ||
            visit.start.toISOString() !== c.startTime ||
            visit.end.toISOString() !== c.endTime
          : c.appointmentId !== id || visit.status !== c.status
      )
        stale();
      return {
        entityType: "appointment",
        entityId: id,
        result: {
          appointmentId: id,
          patientId: selected.id,
          clientId: selected.clientId,
        },
      };
    }
    case "client.update": {
      const row = await client(db, scope, id);
      if (c.clientId !== id || !matchesPatch(row, c.values)) stale();
      return { entityType: "client", entityId: id, result: { clientId: id } };
    }
    case "patient.update": {
      const row = await patient(db, scope, id);
      if (c.patientId !== id || !matchesPatch(row, c.values)) stale();
      return {
        entityType: "patient",
        entityId: id,
        result: { patientId: id, clientId: row.clientId },
      };
    }
    case "client.find":
    case "client.create": {
      const row = await client(db, scope, id);
      if (
        c.kind === "client.find"
          ? c.clientId !== id
          : row.firstName !== c.values.firstName ||
            row.lastName !== c.values.lastName ||
            row.phone !== (c.values.phone ?? null)
      )
        stale();
      return { entityType: "client", entityId: id, result: { clientId: id } };
    }
    case "patient.find":
    case "patient.create": {
      const row = await patient(db, scope, id);
      if (
        c.kind === "patient.find"
          ? c.patientId !== id
          : row.clientId !== c.values.clientId ||
            row.name !== c.values.name ||
            row.species !== c.values.species ||
            row.breed !== (c.values.breed ?? null) ||
            row.sex !== (c.values.sex ?? null)
      )
        stale();
      return {
        entityType: "patient",
        entityId: id,
        result: { patientId: id, clientId: row.clientId },
      };
    }
  }
}
function matchesPatch(
  row: Record<string, unknown>,
  values: Record<string, unknown>,
) {
  return Object.entries(values).every(
    ([key, value]) => value === undefined || row[key] === value,
  );
}
