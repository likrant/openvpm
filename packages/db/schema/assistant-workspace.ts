import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import { practices } from "./practices";
import { users } from "./users";
import { patients } from "./patients";
import { clients } from "./clients";
import { appointments } from "./scheduling";
import { files } from "./files";

export const assistantThreads = pgTable(
  "assistant_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    createdBy: uuid("created_by").notNull(),
    title: varchar("title", { length: 255 }),
    channel: varchar("channel", { length: 32 }).notNull().default("web"),
    status: varchar("status", { length: 24 }).notNull().default("active"),
    language: varchar("language", { length: 16 }).notNull(),
    clientId: uuid("client_id"),
    patientId: uuid("patient_id"),
    appointmentId: uuid("appointment_id"),
    context: jsonb("context").notNull().default({}),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_threads_created_by_fk",
      columns: [t.practiceId, t.createdBy],
      foreignColumns: [users.practiceId, users.id],
    }),
    foreignKey({
      name: "assistant_threads_client_id_fk",
      columns: [t.practiceId, t.clientId],
      foreignColumns: [clients.practiceId, clients.id],
    }),
    foreignKey({
      name: "assistant_threads_patient_id_fk",
      columns: [t.practiceId, t.patientId],
      foreignColumns: [patients.practiceId, patients.id],
    }),
    foreignKey({
      name: "assistant_threads_appointment_id_fk",
      columns: [t.practiceId, t.appointmentId],
      foreignColumns: [appointments.practiceId, appointments.id],
    }),
    uniqueIndex("assistant_threads_practice_id_uq").on(t.practiceId, t.id),
    index("assistant_threads_practice_created_by_last_activity_at_ix").on(
      t.practiceId,
      t.createdBy,
      t.lastActivityAt.desc(),
    ),
    index("assistant_threads_practice_patient_ix")
      .on(t.practiceId, t.patientId)
      .where(sql`${t.patientId} IS NOT NULL`),
    index("assistant_threads_practice_appointment_ix")
      .on(t.practiceId, t.appointmentId)
      .where(sql`${t.appointmentId} IS NOT NULL`),
    index("assistant_threads_expires_at_ix")
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} IS NOT NULL`),
    check("assistant_threads_revision_check", sql`${t.revision} > 0`),
    check(
      "assistant_threads_status_check",
      sql`${t.status} in ('active','closed','archived','expired')`,
    ),
    check(
      "assistant_threads_appointment_id_check",
      sql`${t.appointmentId} is null or ${t.patientId} is not null`,
    ),
  ],
);

export const assistantEvents = pgTable(
  "assistant_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    threadId: uuid("thread_id").notNull(),
    taskId: uuid("task_id"),
    parentEventId: uuid("parent_event_id"),
    sequence: integer("sequence").notNull(),
    eventType: varchar("event_type", { length: 64 }).notNull(),
    actorType: varchar("actor_type", { length: 24 }).notNull(),
    actorId: uuid("actor_id"),
    inputType: varchar("input_type", { length: 24 }),
    content: text("content"),
    payload: jsonb("payload"),
    taskRevision: integer("task_revision"),
    provider: varchar("provider", { length: 64 }),
    model: varchar("model", { length: 128 }),
    externalMessageId: varchar("external_message_id", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_events_thread_id_fk",
      columns: [t.practiceId, t.threadId],
      foreignColumns: [assistantThreads.practiceId, assistantThreads.id],
    }),
    foreignKey({
      name: "assistant_events_task_id_fk",
      columns: [t.practiceId, t.threadId, t.taskId],
      foreignColumns: [
        assistantTasks.practiceId,
        assistantTasks.threadId,
        assistantTasks.id,
      ],
    }),
    foreignKey({
      name: "assistant_events_parent_event_id_fk",
      columns: [t.practiceId, t.threadId, t.parentEventId],
      foreignColumns: [t.practiceId, t.threadId, t.id],
    }),
    foreignKey({
      name: "assistant_events_actor_id_fk",
      columns: [t.practiceId, t.actorId],
      foreignColumns: [users.practiceId, users.id],
    }),
    uniqueIndex("assistant_events_practice_thread_id_uq").on(
      t.practiceId,
      t.threadId,
      t.id,
    ),
    uniqueIndex("assistant_events_thread_sequence_uq").on(
      t.threadId,
      t.sequence,
    ),
    index("assistant_events_task_created_at_ix")
      .on(t.taskId, t.createdAt)
      .where(sql`${t.taskId} IS NOT NULL`),
    index("assistant_events_parent_event_ix")
      .on(t.parentEventId)
      .where(sql`${t.parentEventId} IS NOT NULL`),
    index("assistant_events_expires_at_ix")
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} IS NOT NULL`),
    uniqueIndex("assistant_events_practice_external_message_uq")
      .on(t.practiceId, t.externalMessageId)
      .where(sql`${t.externalMessageId} IS NOT NULL`),
    check(
      "assistant_events_sequence_check",
      sql`${t.sequence} > 0 and ${t.taskRevision} > 0`,
    ),
    check(
      "assistant_events_actor_type_check",
      sql`${t.actorType} in ('user','assistant','provider','system') and (${t.actorType} <> 'user' or ${t.actorId} is not null)`,
    ),
    check(
      "assistant_events_task_revision_check",
      sql`${t.taskRevision} is null or ${t.taskId} is not null`,
    ),
    check(
      "assistant_events_parent_event_id_check",
      sql`${t.parentEventId} <> ${t.id}`,
    ),
  ],
);

export const assistantTasks = pgTable(
  "assistant_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    threadId: uuid("thread_id").notNull(),
    createdBy: uuid("created_by").notNull(),
    originEventId: uuid("origin_event_id").notNull(),
    kind: varchar("kind", { length: 100 }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    status: varchar("status", { length: 32 }).notNull().default("draft"),
    sortOrder: integer("sort_order").notNull().default(0),
    clientId: uuid("client_id"),
    patientId: uuid("patient_id"),
    appointmentId: uuid("appointment_id"),
    input: jsonb("input").notNull().default({}),
    output: jsonb("output"),
    validation: jsonb("validation"),
    expectedVersion: jsonb("expected_version"),
    schemaVersion: smallint("schema_version").notNull().default(1),
    revision: integer("revision").notNull().default(1),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedRevision: integer("approved_revision"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_tasks_thread_id_fk",
      columns: [t.practiceId, t.threadId],
      foreignColumns: [assistantThreads.practiceId, assistantThreads.id],
    }),
    foreignKey({
      name: "assistant_tasks_created_by_fk",
      columns: [t.practiceId, t.createdBy],
      foreignColumns: [users.practiceId, users.id],
    }),
    foreignKey({
      name: "assistant_tasks_origin_event_id_fk",
      columns: [t.practiceId, t.threadId, t.originEventId],
      foreignColumns: [
        assistantEvents.practiceId,
        assistantEvents.threadId,
        assistantEvents.id,
      ],
    }),
    foreignKey({
      name: "assistant_tasks_client_id_fk",
      columns: [t.practiceId, t.clientId],
      foreignColumns: [clients.practiceId, clients.id],
    }),
    foreignKey({
      name: "assistant_tasks_patient_id_fk",
      columns: [t.practiceId, t.patientId],
      foreignColumns: [patients.practiceId, patients.id],
    }),
    foreignKey({
      name: "assistant_tasks_appointment_id_fk",
      columns: [t.practiceId, t.appointmentId],
      foreignColumns: [appointments.practiceId, appointments.id],
    }),
    foreignKey({
      name: "assistant_tasks_approved_by_fk",
      columns: [t.practiceId, t.approvedBy],
      foreignColumns: [users.practiceId, users.id],
    }),
    uniqueIndex("assistant_tasks_practice_thread_id_uq").on(
      t.practiceId,
      t.threadId,
      t.id,
    ),
    index("assistant_tasks_thread_sort_order_id_ix").on(
      t.threadId,
      t.sortOrder,
      t.id,
    ),
    index("assistant_tasks_thread_status_ix").on(t.threadId, t.status),
    index("assistant_tasks_practice_patient_created_at_ix")
      .on(t.practiceId, t.patientId, t.createdAt)
      .where(sql`${t.patientId} IS NOT NULL`),
    index("assistant_tasks_practice_appointment_ix")
      .on(t.practiceId, t.appointmentId)
      .where(sql`${t.appointmentId} IS NOT NULL`),
    index("assistant_tasks_expires_at_ix")
      .on(t.expiresAt)
      .where(
        sql`${t.expiresAt} IS NOT NULL AND ${t.status} IN ('draft','blocked','needs_input','ready','approved','failed')`,
      ),
    check(
      "assistant_tasks_revision_check",
      sql`${t.revision} > 0 and ${t.schemaVersion} > 0`,
    ),
    check(
      "assistant_tasks_status_check",
      sql`${t.status} in ('draft','blocked','needs_input','ready','approved','executing','completed','failed','reconciling','rejected','superseded','expired')`,
    ),
    check(
      "assistant_tasks_appointment_id_check",
      sql`${t.appointmentId} is null or ${t.patientId} is not null`,
    ),
    check(
      "assistant_tasks_num_nonnulls_check",
      sql`(num_nonnulls(${t.approvedBy},${t.approvedAt},${t.approvedRevision}) = 0 and ${t.status} <> 'approved') or (num_nonnulls(${t.approvedBy},${t.approvedAt},${t.approvedRevision}) = 3 and ${t.approvedRevision} = ${t.revision})`,
    ),
  ],
);

export const assistantTaskDependencies = pgTable(
  "assistant_task_dependencies",
  {
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    threadId: uuid("thread_id").notNull(),
    taskId: uuid("task_id").notNull(),
    dependsOnTaskId: uuid("depends_on_task_id").notNull(),
    dependencyType: varchar("dependency_type", { length: 24 }).notNull(),
    outputKey: varchar("output_key", { length: 128 }),
    inputKey: varchar("input_key", { length: 128 }),
    boundRevision: integer("bound_revision"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_task_dependencies_thread_id_fk",
      columns: [t.practiceId, t.threadId],
      foreignColumns: [assistantThreads.practiceId, assistantThreads.id],
    }),
    foreignKey({
      name: "assistant_task_dependencies_task_id_fk",
      columns: [t.practiceId, t.threadId, t.taskId],
      foreignColumns: [
        assistantTasks.practiceId,
        assistantTasks.threadId,
        assistantTasks.id,
      ],
    }),
    foreignKey({
      name: "assistant_task_dependencies_depends_on_task_id_fk",
      columns: [t.practiceId, t.threadId, t.dependsOnTaskId],
      foreignColumns: [
        assistantTasks.practiceId,
        assistantTasks.threadId,
        assistantTasks.id,
      ],
    }),
    uniqueIndex("assistant_task_dependencies_task_input_key_uq")
      .on(t.taskId, t.inputKey)
      .where(sql`${t.inputKey} IS NOT NULL`),
    uniqueIndex("assistant_task_dependencies_task_depends_on_task_uq")
      .on(t.taskId, t.dependsOnTaskId)
      .where(sql`${t.inputKey} IS NULL`),
    index("assistant_task_dependencies_depends_on_task_task_ix").on(
      t.dependsOnTaskId,
      t.taskId,
    ),
    check(
      "assistant_task_dependencies_task_id_check",
      sql`${t.taskId} <> ${t.dependsOnTaskId} and ${t.boundRevision} > 0`,
    ),
    check(
      "assistant_task_dependencies_input_key_check",
      sql`(${t.inputKey} is null) = (${t.outputKey} is null) and (${t.dependencyType} = 'optional' or (${t.dependencyType} = 'data' and ${t.inputKey} is not null) or (${t.dependencyType} = 'required' and ${t.inputKey} is null))`,
    ),
  ],
);

export const assistantArtifacts = pgTable(
  "assistant_artifacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    threadId: uuid("thread_id").notNull(),
    eventId: uuid("event_id").notNull(),
    uploadedBy: uuid("uploaded_by").notNull(),
    ordinal: smallint("ordinal").notNull(),
    kind: varchar("kind", { length: 32 }).notNull(),
    originalName: varchar("original_name", { length: 255 }),
    storageProvider: varchar("storage_provider", { length: 32 }).notNull(),
    storageKey: varchar("storage_key", { length: 512 }),
    mimeType: varchar("mime_type", { length: 128 }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    checksumSha256: varchar("checksum_sha256", { length: 64 }).notNull(),
    storageStatus: varchar("storage_status", { length: 32 })
      .notNull()
      .default("pending_upload"),
    objectVersionId: varchar("object_version_id", { length: 255 }),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_artifacts_thread_id_fk",
      columns: [t.practiceId, t.threadId],
      foreignColumns: [assistantThreads.practiceId, assistantThreads.id],
    }),
    foreignKey({
      name: "assistant_artifacts_event_id_fk",
      columns: [t.practiceId, t.threadId, t.eventId],
      foreignColumns: [
        assistantEvents.practiceId,
        assistantEvents.threadId,
        assistantEvents.id,
      ],
    }),
    foreignKey({
      name: "assistant_artifacts_uploaded_by_fk",
      columns: [t.practiceId, t.uploadedBy],
      foreignColumns: [users.practiceId, users.id],
    }),
    uniqueIndex("assistant_artifacts_practice_thread_id_uq").on(
      t.practiceId,
      t.threadId,
      t.id,
    ),
    uniqueIndex("assistant_artifacts_event_ordinal_uq").on(
      t.eventId,
      t.ordinal,
    ),
    uniqueIndex("assistant_artifacts_practice_storage_key_uq")
      .on(t.practiceId, t.storageKey)
      .where(sql`${t.storageKey} IS NOT NULL`),
    index("assistant_artifacts_practice_checksum_sha256_ix").on(
      t.practiceId,
      t.checksumSha256,
    ),
    index("assistant_artifacts_storage_status_expires_at_ix").on(
      t.storageStatus,
      t.expiresAt,
    ),
    check(
      "assistant_artifacts_ordinal_check",
      sql`${t.ordinal} > 0 and ${t.sizeBytes} > 0`,
    ),
    check(
      "assistant_artifacts_kind_check",
      sql`${t.kind} in ('image','pdf','document','audio')`,
    ),
    check(
      "assistant_artifacts_checksum_sha_check",
      sql`checksum_sha256 ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "assistant_artifacts_storage_status_check",
      sql`${t.storageStatus} in ('pending_upload','available','failed','corrupt','cleanup_pending','deleted')`,
    ),
    check(
      "assistant_artifacts_storage_status_available_check",
      sql`${t.storageStatus} <> 'available' or num_nonnulls(${t.storageKey},${t.verifiedAt},${t.expiresAt}) = 3`,
    ),
    check(
      "assistant_artifacts_storage_status_deleted_check",
      sql`(${t.storageStatus} = 'deleted') = (${t.deletedAt} is not null)`,
    ),
  ],
);

export const assistantTaskSources = pgTable(
  "assistant_task_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    threadId: uuid("thread_id").notNull(),
    taskId: uuid("task_id").notNull(),
    taskRevision: integer("task_revision").notNull(),
    eventId: uuid("event_id").notNull(),
    artifactId: uuid("artifact_id"),
    sourceRole: varchar("source_role", { length: 32 }).notNull(),
    fieldPath: varchar("field_path", { length: 255 }),
    locator: jsonb("locator"),
    disposition: varchar("disposition", { length: 32 }),
    fileId: uuid("file_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_task_sources_thread_id_fk",
      columns: [t.practiceId, t.threadId],
      foreignColumns: [assistantThreads.practiceId, assistantThreads.id],
    }),
    foreignKey({
      name: "assistant_task_sources_task_id_fk",
      columns: [t.practiceId, t.threadId, t.taskId],
      foreignColumns: [
        assistantTasks.practiceId,
        assistantTasks.threadId,
        assistantTasks.id,
      ],
    }),
    foreignKey({
      name: "assistant_task_sources_event_id_fk",
      columns: [t.practiceId, t.threadId, t.eventId],
      foreignColumns: [
        assistantEvents.practiceId,
        assistantEvents.threadId,
        assistantEvents.id,
      ],
    }),
    foreignKey({
      name: "assistant_task_sources_artifact_id_fk",
      columns: [t.practiceId, t.threadId, t.artifactId],
      foreignColumns: [
        assistantArtifacts.practiceId,
        assistantArtifacts.threadId,
        assistantArtifacts.id,
      ],
    }),
    foreignKey({
      name: "assistant_task_sources_file_id_fk",
      columns: [t.practiceId, t.fileId],
      foreignColumns: [files.practiceId, files.id],
    }),
    index("assistant_task_sources_task_task_revision_ix").on(
      t.taskId,
      t.taskRevision,
    ),
    index("assistant_task_sources_artifact_ix")
      .on(t.artifactId)
      .where(sql`${t.artifactId} IS NOT NULL`),
    index("assistant_task_sources_event_ix").on(t.eventId),
    index("assistant_task_sources_file_ix")
      .on(t.fileId)
      .where(sql`${t.fileId} IS NOT NULL`),
    check(
      "assistant_task_sources_task_revision_check",
      sql`${t.taskRevision} > 0`,
    ),
    check(
      "assistant_task_sources_source_role_check",
      sql`${t.sourceRole} in ('primary','supporting','correction','reference')`,
    ),
    check(
      "assistant_task_sources_case_check",
      sql`case when ${t.disposition} is null then ${t.artifactId} is null and ${t.fileId} is null when ${t.disposition} = 'reference' then ${t.fileId} is not null when ${t.disposition} = 'attach' then ${t.artifactId} is not null when ${t.disposition} in ('extract_only','undecided') then ${t.artifactId} is not null and ${t.fileId} is null else false end`,
    ),
  ],
);

export const assistantOperations = pgTable(
  "assistant_operations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    threadId: uuid("thread_id").notNull(),
    taskId: uuid("task_id").notNull(),
    taskRevision: integer("task_revision").notNull(),
    operationType: varchar("operation_type", { length: 100 }).notNull(),
    sequence: integer("sequence").notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    status: varchar("status", { length: 32 }).notNull().default("pending"),
    executedBy: uuid("executed_by").notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    result: jsonb("result"),
    entityType: varchar("entity_type", { length: 100 }),
    entityId: uuid("entity_id"),
    attemptCount: integer("attempt_count").notNull().default(0),
    errorCode: varchar("error_code", { length: 100 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "assistant_operations_thread_id_fk",
      columns: [t.practiceId, t.threadId],
      foreignColumns: [assistantThreads.practiceId, assistantThreads.id],
    }),
    foreignKey({
      name: "assistant_operations_task_id_fk",
      columns: [t.practiceId, t.threadId, t.taskId],
      foreignColumns: [
        assistantTasks.practiceId,
        assistantTasks.threadId,
        assistantTasks.id,
      ],
    }),
    foreignKey({
      name: "assistant_operations_executed_by_fk",
      columns: [t.practiceId, t.executedBy],
      foreignColumns: [users.practiceId, users.id],
    }),
    uniqueIndex("assistant_operations_practice_idempotency_key_uq").on(
      t.practiceId,
      t.idempotencyKey,
    ),
    uniqueIndex("assistant_operations_task_task_revision_sequence_uq").on(
      t.taskId,
      t.taskRevision,
      t.sequence,
    ),
    index("assistant_operations_status_updated_at_ix").on(
      t.status,
      t.updatedAt,
    ),
    index("assistant_operations_practice_entity_type_entity_ix")
      .on(t.practiceId, t.entityType, t.entityId)
      .where(sql`${t.entityId} IS NOT NULL`),
    check(
      "assistant_operations_sequence_check",
      sql`${t.sequence} > 0 and ${t.taskRevision} > 0 and ${t.attemptCount} >= 0`,
    ),
    check(
      "assistant_operations_allowed_status_check",
      sql`${t.status} in ('pending','executing','completed','failed','reconciling','cancelled')`,
    ),
    check(
      "assistant_operations_request_hash_check",
      sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "assistant_operations_completed_check",
      sql`${t.status} <> 'completed' or ${t.completedAt} is not null`,
    ),
  ],
);
