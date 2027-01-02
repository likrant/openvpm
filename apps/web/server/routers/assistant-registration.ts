import { and, eq, isNull, or, sql, lt, gt, desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { assistantRegistrationDrafts, auditLog, clients, patients, practices } from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { createRouter, protectedProcedure, requireFeature, requireRole } from "../trpc";
import { clientCreateInput, createClientRecord } from "./clients";
import { patientCreateInput, createPatientRecord } from "./patients";
import { clientSearchContainsPattern } from "@/lib/clients/search";
import { patientSearchContainsPattern } from "@/lib/patients/search";
import { lockRegistration } from "@/lib/assistant/registration-lock";
import { registrationPlanSchema, sameIds, type RegistrationPlan } from "@/lib/assistant/registration";

const procedure = protectedProcedure.use(requireRole("admin", "veterinarian")).use(requireFeature("agent")).use(async ({ next }) => {
  const result = await next();
  // Database errors can contain bound personal details. Never expose or send
  // their causes to the application's generic error reporting pipeline.
  if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR") throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The registration request could not be completed." });
  return result;
});
const activeClient = (practiceId: string) => and(eq(clients.practiceId, practiceId), isNull(clients.deletedAt));
const activePatient = (practiceId: string) => and(eq(patients.practiceId, practiceId), isNull(patients.deletedAt));
const searchPattern = (value: string) => clientSearchContainsPattern(value.trim());

export async function lookupClients(db: Database, practiceId: string, name: string, phone = "") {
  const terms = [];
  if (name.trim()) {
    const pattern = searchPattern(name);
    terms.push(sql`concat_ws(' ', ${clients.firstName}, ${clients.lastName}) ilike ${pattern} escape '\\'`);
    // Both name orders occur on clinic documents; review is always explicit.
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length > 1) {
      const reversed = searchPattern([...parts].reverse().join(" "));
      terms.push(sql`concat_ws(' ', ${clients.firstName}, ${clients.lastName}) ilike ${reversed} escape '\\'`);
      const wordMatches = parts.map(part => {
        const word = searchPattern(part);
        return sql`concat_ws(' ', ${clients.firstName}, ${clients.lastName}) ilike ${word} escape '\\'`;
      });
      terms.push(and(...wordMatches)!);
    }
  }
  const digits = phone.replace(/\D/g, "");
  if (digits.length >= 7) terms.push(sql`regexp_replace(coalesce(${clients.phone}, ''), '[^0-9]', '', 'g') = ${digits}`);
  if (!terms.length) return [];
  const rows = await db.select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName, phone: clients.phone })
    .from(clients).where(and(activeClient(practiceId), or(...terms))).limit(26);
  if (rows.length > 25) throw new TRPCError({ code: "BAD_REQUEST", message: "Too many matching clients. Search more specifically." });
  return rows;
}

export async function lookupPatients(db: Database, practiceId: string, name: string, ownerId?: string) {
  if (!name.trim() && !ownerId) return [];
  const pattern = name.trim() ? patientSearchContainsPattern(name.trim()) : undefined;
  const rows = await db.select({ id: patients.id, name: patients.name, species: patients.species, breed: patients.breed, sex: patients.sex, dob: patients.dob, status: patients.status, clientId: patients.clientId, firstName: clients.firstName, lastName: clients.lastName })
    .from(patients).innerJoin(clients, and(eq(patients.clientId, clients.id), activeClient(practiceId)))
    .where(and(activePatient(practiceId), ownerId ? eq(patients.clientId, ownerId) : undefined, pattern ? sql`${patients.name} ilike ${pattern} escape '\\'` : undefined)).limit(26);
  if (rows.length > 25) throw new TRPCError({ code: "BAD_REQUEST", message: "Too many matching patients. Search more specifically." });
  return rows;
}

async function matches(db: Database, practiceId: string, plan: RegistrationPlan) {
  const clientMatches = plan.client.kind === "new" ? await lookupClients(db, practiceId, `${plan.client.firstName} ${plan.client.lastName}`, plan.client.phone) : [];
  const patientMatches = plan.patient.kind === "new" ? await lookupPatients(db, practiceId, plan.patient.name) : [];
  return { clientMatches, patientMatches };
}

async function validateSelection(db: Database, practiceId: string, plan: RegistrationPlan) {
  const [practice] = await db.select({ id: practices.id }).from(practices).where(and(eq(practices.id, practiceId), isNull(practices.deletedAt))).limit(1);
  if (!practice) throw new TRPCError({ code: "NOT_FOUND", message: "Practice not found." });
  let selectedClient: { id: string; firstName: string; lastName: string; phone: string | null } | null = null;
  let selectedPatient: { id: string; name: string; species: string; breed: string | null; sex: string | null; dob: string | null; status: string } | null = null;
  if (plan.client.kind === "existing") {
    const [client] = await db.select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName, phone: clients.phone }).from(clients).where(and(activeClient(practiceId), eq(clients.id, plan.client.id))).limit(1);
    if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found." });
    selectedClient = client;
    if (plan.patient.kind === "existing") {
      const [patient] = await db.select({ id: patients.id, name: patients.name, species: patients.species, breed: patients.breed, sex: patients.sex, dob: patients.dob, status: patients.status }).from(patients).where(and(activePatient(practiceId), eq(patients.id, plan.patient.id), eq(patients.clientId, client.id))).limit(1);
      if (!patient) throw new TRPCError({ code: "BAD_REQUEST", message: "The selected patient does not belong to this client." });
      selectedPatient = patient;
    }
  }
  return { selectedClient, selectedPatient };
}

/** Snapshot both identities and their displayed details without storing names twice. */
function snapshots(found: Awaited<ReturnType<typeof matches>>, selected: Awaited<ReturnType<typeof validateSelection>>) {
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  return {
    clients: [...found.clientMatches.map(row => `${row.id}:${hash(row)}`), ...(selected.selectedClient ? [`selected:${hash(selected.selectedClient)}`] : [])],
    patients: [...found.patientMatches.map(row => `${row.id}:${hash(row)}`), ...(selected.selectedPatient ? [`selected:${hash(selected.selectedPatient)}`] : [])],
  };
}

async function audit(db: Database, practiceId: string, userId: string, id: string, action: string) {
  await db.insert(auditLog).values({ practiceId, userId, entityType: "assistant_registration", entityId: id, action, changes: {} });
}

export const assistantRegistrationRouter = createRouter({
  active: procedure.query(async ({ ctx }) => {
    const [row] = await ctx.db.select({ id: assistantRegistrationDrafts.id }).from(assistantRegistrationDrafts).where(and(eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id), eq(assistantRegistrationDrafts.status, "pending"), gt(assistantRegistrationDrafts.expiresAt, new Date()))).orderBy(desc(assistantRegistrationDrafts.createdAt)).limit(1);
    return row ?? null;
  }),
  search: procedure.input(z.union([
    z.object({ query: z.string().trim().min(2).max(128), ownerId: z.string().uuid().optional() }).strict(),
    z.object({ ownerId: z.string().uuid().optional(), queries: z.array(z.string().trim().min(2).max(128)).min(1).max(8) }).strict(),
  ])).mutation(async ({ ctx, input }) => {
    const queries = "queries" in input ? input.queries : [input.query];
    const found = await Promise.all([...new Set(queries)].map(query => Promise.all([
      input.ownerId ? [] : lookupClients(ctx.db, ctx.practiceId, query, query),
      lookupPatients(ctx.db, ctx.practiceId, query, input.ownerId),
    ])));
    const unique = <T extends { id: string }>(rows: T[]) =>
      [...new Map(rows.map(row => [row.id, row])).values()];
    const matches = unique(found.flatMap(([, rows]) => rows));
    const showOwnerPets = input.ownerId && !matches.length;
    return {
      clientMatches: unique(found.flatMap(([rows]) => rows)),
      patientMatches: showOwnerPets
        ? await lookupPatients(ctx.db, ctx.practiceId, "", input.ownerId)
        : matches,
      otherPets: !!showOwnerPets,
    };
  }),
  preview: procedure.input(registrationPlanSchema).mutation(async ({ ctx, input }) => {
    const selected = await validateSelection(ctx.db, ctx.practiceId, input);
    const found = await matches(ctx.db, ctx.practiceId, input);
    // A newer reviewed plan supersedes this user's earlier pending plans.
    await ctx.db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`assistant-preview:${ctx.practiceId}:${ctx.user.id}`}, 0))`);
    await ctx.db.update(assistantRegistrationDrafts).set({ status: "superseded", plan: null, clientMatchIds: [], patientMatchIds: [] }).where(and(eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id), eq(assistantRegistrationDrafts.status, "pending")));
    // Expired unconfirmed plans have no value for retry recovery.
    await ctx.db.delete(assistantRegistrationDrafts).where(and(eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id), lt(assistantRegistrationDrafts.expiresAt, new Date()), eq(assistantRegistrationDrafts.status, "superseded")));
    const [draft] = await ctx.db.insert(assistantRegistrationDrafts).values({ practiceId: ctx.practiceId, createdBy: ctx.user.id, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), plan: input, clientMatchIds: snapshots(found, selected).clients, patientMatchIds: snapshots(found, selected).patients }).returning({ id: assistantRegistrationDrafts.id });
    if (!draft) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    await audit(ctx.db, ctx.practiceId, ctx.user.id, draft.id, "previewed");
    return { id: draft.id, plan: input, ...selected, ...found };
  }),
  getDraft: procedure.input(z.object({ id: z.string().uuid() }).strict()).query(async ({ ctx, input }) => {
    const [row] = await ctx.db.select().from(assistantRegistrationDrafts).where(and(eq(assistantRegistrationDrafts.id, input.id), eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id))).limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    if (row.status === "completed") return { status: "completed" as const, clientId: row.resultClientId!, patientId: row.resultPatientId };
    if (row.status !== "pending" || row.expiresAt <= new Date()) return { status: "expired" as const };
    const plan = registrationPlanSchema.parse(row.plan);
    const selected = await validateSelection(ctx.db, ctx.practiceId, plan);
    const found = await matches(ctx.db, ctx.practiceId, plan);
    return { status: "pending" as const, plan, ...selected, ...found, changed: !sameIds(snapshots(found, selected).clients, row.clientMatchIds) || !sameIds(snapshots(found, selected).patients, row.patientMatchIds) };
  }),
  discard: procedure.input(z.object({ id: z.string().uuid() }).strict()).mutation(async ({ ctx, input }) => {
    const [row] = await ctx.db.select().from(assistantRegistrationDrafts).where(and(eq(assistantRegistrationDrafts.id, input.id), eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id))).for("update").limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    if (row.status === "completed") return { status: "completed" as const, clientId: row.resultClientId!, patientId: row.resultPatientId };
    if (row.status === "pending") {
      await ctx.db.update(assistantRegistrationDrafts).set({ status: "superseded", plan: null, clientMatchIds: [], patientMatchIds: [] }).where(eq(assistantRegistrationDrafts.id, row.id));
      await audit(ctx.db, ctx.practiceId, ctx.user.id, row.id, "discarded");
    }
    return { status: "discarded" as const };
  }),
  confirm: procedure.input(z.object({ id: z.string().uuid(), acknowledgeMatches: z.boolean() }).strict()).mutation(async ({ ctx, input }) => {
    // Serialize this assistant's commits for the practice, then recheck matches.
    await lockRegistration(ctx.db, ctx.practiceId);
    const [row] = await ctx.db.select().from(assistantRegistrationDrafts).where(and(eq(assistantRegistrationDrafts.id, input.id), eq(assistantRegistrationDrafts.practiceId, ctx.practiceId), eq(assistantRegistrationDrafts.createdBy, ctx.user.id))).for("update").limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    if (row.status === "completed") return { clientId: row.resultClientId!, patientId: row.resultPatientId, replay: true };
    if (row.status !== "pending" || row.expiresAt <= new Date()) throw new TRPCError({ code: "CONFLICT", message: "The reviewed plan has expired or changed. Review it again." });
    const plan = registrationPlanSchema.parse(row.plan);
    const selected = await validateSelection(ctx.db, ctx.practiceId, plan);
    const found = await matches(ctx.db, ctx.practiceId, plan);
    if (!sameIds(snapshots(found, selected).clients, row.clientMatchIds) || !sameIds(snapshots(found, selected).patients, row.patientMatchIds)) throw new TRPCError({ code: "CONFLICT", message: "Possible matches changed. Review the plan again." });
    if ((found.clientMatches.length || found.patientMatches.length) && !input.acknowledgeMatches) throw new TRPCError({ code: "BAD_REQUEST", message: "Review and acknowledge possible duplicates first." });
    const clientId = plan.client.kind === "existing" ? plan.client.id : (await createClientRecord(ctx, clientCreateInput.parse({ firstName: plan.client.firstName, lastName: plan.client.lastName, phone: plan.client.phone }))).id;
    const patientId = plan.patient.kind === "none" ? null : plan.patient.kind === "existing" ? plan.patient.id : (await createPatientRecord(ctx, patientCreateInput.parse({ clientId, name: plan.patient.name, species: plan.patient.species, breed: plan.patient.breed, sex: plan.patient.sex }))).id;
    await ctx.db.update(assistantRegistrationDrafts).set({ status: "completed", plan: null, clientMatchIds: [], patientMatchIds: [], resultClientId: clientId, resultPatientId: patientId }).where(eq(assistantRegistrationDrafts.id, row.id));
    await audit(ctx.db, ctx.practiceId, ctx.user.id, row.id, "confirmed");
    return { clientId, patientId, replay: false };
  }),
});
