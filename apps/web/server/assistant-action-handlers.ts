import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { clients, patients } from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { clientCreateInput, createClientRecord } from "./routers/clients";
import { patientCreateInput, createPatientRecord } from "./routers/patients";
import {
  lookupClients,
  lookupPatients,
} from "./routers/assistant-registration";
import { lockRegistration } from "@/lib/assistant/registration-lock";
import { TRPCError } from "@trpc/server";

type Context = Parameters<typeof createClientRecord>[0];
const uuid = z.string().uuid();
// Only reviewed fields reach native validators. Model evidence is never a command.
export const command = z.discriminatedUnion("kind", [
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

// Exhaustive dispatch. Both UIs take the same registration lock before creation.
export async function inspectAction(
  db: Database,
  scope: string,
  c: Command,
  boundClient?: string,
) {
  switch (c.kind) {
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
