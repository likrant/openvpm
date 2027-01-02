import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { practices } from "./practices";
import { users } from "./users";

/** Reviewable registration plans and durable, idempotent results. */
export const assistantRegistrationDrafts = pgTable("assistant_registration_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  practiceId: uuid("practice_id").notNull().references(() => practices.id),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  plan: jsonb("plan"),
  clientMatchIds: jsonb("client_match_ids").$type<string[]>().notNull(),
  patientMatchIds: jsonb("patient_match_ids").$type<string[]>().notNull(),
  resultClientId: uuid("result_client_id"),
  resultPatientId: uuid("result_patient_id"),
}, table => ({
  practiceIdUq: uniqueIndex("assistant_registration_practice_id_uq").on(table.practiceId, table.id),
  creatorIdx: index("assistant_registration_creator_idx").on(table.practiceId, table.createdBy, table.createdAt),
  creatorTenantFk: foreignKey({ columns: [table.practiceId, table.createdBy], foreignColumns: [users.practiceId, users.id], name: "assistant_registration_creator_tenant_fk" }),
  statusCheck: check("assistant_registration_status_check", sql`${table.status} in ('pending', 'completed', 'superseded')`),
  resultCheck: check("assistant_registration_result_check", sql`(${table.status} <> 'completed') or (${table.resultClientId} is not null)`),
}));
