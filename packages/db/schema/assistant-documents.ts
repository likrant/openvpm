import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { practices } from "./practices";
import { users } from "./users";

/** Actor-scoped reviewed import with durable, idempotent confirmation. */
export const assistantDocumentDrafts = pgTable("assistant_document_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  practiceId: uuid("practice_id").notNull().references(() => practices.id),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  plan: jsonb("plan"),
  result: jsonb("result"),
}, table => ({
  practiceIdUq: uniqueIndex("assistant_document_practice_id_uq").on(table.practiceId, table.id),
  creatorIdx: index("assistant_document_creator_idx").on(table.practiceId, table.createdBy, table.createdAt),
  creatorTenantFk: foreignKey({ columns: [table.practiceId, table.createdBy], foreignColumns: [users.practiceId, users.id], name: "assistant_document_creator_tenant_fk" }),
  statusCheck: check("assistant_document_status_check", sql`${table.status} in ('pending', 'completed', 'discarded')`),
}));
