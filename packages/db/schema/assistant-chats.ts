import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { practices } from "./practices";
import { users } from "./users";

/** Private per-actor chat. Audio and original attachments are never stored. */
export const assistantChats = pgTable("assistant_chats", {
  id: uuid("id").primaryKey().defaultRandom(),
  practiceId: uuid("practice_id").notNull().references(() => practices.id),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  turns: jsonb("turns").notNull().default(sql`'[]'::jsonb`),
}, table => ({
  practiceIdUq: uniqueIndex("assistant_chats_practice_id_uq").on(table.practiceId, table.id),
  creatorIdx: index("assistant_chats_creator_idx").on(table.practiceId, table.createdBy, table.updatedAt),
  creatorTenantFk: foreignKey({ columns: [table.practiceId, table.createdBy], foreignColumns: [users.practiceId, users.id], name: "assistant_chats_creator_tenant_fk" }),
  turnsShape: check("assistant_chats_turns_shape", sql`jsonb_typeof(${table.turns}) = 'array' and jsonb_array_length(${table.turns}) <= 50`),
}));
