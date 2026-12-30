-- Compatibility bridge for installations that used the earlier fork migration numbers.
-- Applies missing 0125-0128 schema changes without rewriting the Drizzle ledger.

SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "growth_leads" ADD COLUMN IF NOT EXISTS "updates_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "growth_leads" ADD COLUMN IF NOT EXISTS "updates_disclosure" varchar(32);

SET LOCAL lock_timeout = '5s';--> statement-breakpoint
SET LOCAL statement_timeout = '5min';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "community_checkins" (
	"receipt_hash" varchar(64) PRIMARY KEY NOT NULL,
	"country" varchar(2),
	"activity" varchar(16),
	"map_consent" boolean DEFAULT false NOT NULL,
	CONSTRAINT "community_checkins_response" CHECK (("community_checkins"."country" is null and "community_checkins"."activity" is null and not "community_checkins"."map_consent")
        or ("community_checkins"."country" is not null and "community_checkins"."country" ~ '^[A-Z]{2}$'
          and "community_checkins"."activity" is not null and "community_checkins"."activity" in ('exploring','building','piloting','running')))
);
--> statement-breakpoint
ALTER TABLE "community_checkins" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS system_only ON community_checkins;
CREATE POLICY system_only ON community_checkins
USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on')
WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on');
--> statement-breakpoint
REVOKE ALL ON community_checkins FROM PUBLIC;
--> statement-breakpoint
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON community_checkins FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- The first e-sign version saved the signed PDF, but not its fingerprint. 0102
-- could not fill in the file record for those forms and left them protected in
-- place, so a restore refuses the whole backup of a clinic that has one.
--
-- This is the one way to complete such a record. It runs in system context
-- only, once per form, and only fills in empty fields: the wording, signer,
-- dates and PDF stay as they were signed. The caller must first prove that the
-- stored PDF is the one from the signing. A note in the clinic's audit log is
-- part of the same change, so the record cannot be completed without one.
CREATE OR REPLACE FUNCTION public.record_legacy_signed_consent_file(
  p_practice_id uuid,
  p_consent_request_id uuid,
  p_file_id uuid,
  p_expected_file_key text,
  p_expected_size integer,
  p_checksum text,
  p_object_stored_at timestamptz,
  p_object_etag text,
  p_object_version_id text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  form record;
BEGIN
  IF NOT public.app_rls_bypass() THEN RETURN false; END IF;
  IF p_expected_file_key IS NULL
     OR p_expected_size IS NULL
     OR p_expected_size <= 0
     OR p_checksum IS NULL
     OR p_checksum !~ '^[0-9a-f]{64}$'
     OR p_object_stored_at IS NULL
  THEN RETURN false; END IF;

  SELECT consent.id, consent.patient_id, consent.appointment_id
  INTO form
  FROM public.consent_requests AS consent
  WHERE consent.id = p_consent_request_id
    AND consent.practice_id = p_practice_id
    AND consent.file_id = p_file_id
    AND consent.status = 'signed'
    AND consent.deleted_at IS NULL
    AND consent.signature_method IS NULL
    AND consent.signer_attestation_version IS NULL
    AND consent.document_render_version IS NULL
    AND consent.signed_file_key IS NULL
    AND consent.signed_file_checksum_sha256 IS NULL
    AND consent.signed_file_size_bytes IS NULL
    AND consent.signed_file_object_etag IS NULL
    AND consent.signed_file_object_version_id IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.files AS file
  SET checksum_sha256 = p_checksum,
      source = 'consent_signature',
      idempotency_key = form.id,
      storage_status = 'available',
      storage_verified_at = pg_catalog.clock_timestamp(),
      object_etag = p_object_etag,
      object_version_id = p_object_version_id
  WHERE file.id = p_file_id
    AND file.practice_id = p_practice_id
    AND file.file_key = p_expected_file_key
    AND file.file_size_bytes = p_expected_size
    AND file.checksum_sha256 IS NULL
    AND file.source IS NULL
    AND file.idempotency_key IS NULL
    AND file.storage_status = 'unverified'
    AND file.deleted_at IS NULL
    AND file.category = 'consents'
    AND file.mime_type = 'application/pdf'
    AND file.entity_type = 'patient'
    AND file.entity_id = form.patient_id
    AND file.patient_id = form.patient_id
    AND file.appointment_id IS NOT DISTINCT FROM form.appointment_id;
  IF NOT FOUND THEN RETURN false; END IF;

  -- The deferred binding guard from 0103 checks both rows again at commit.
  UPDATE public.consent_requests AS consent
  SET signed_file_key = p_expected_file_key,
      signed_file_checksum_sha256 = p_checksum,
      signed_file_size_bytes = p_expected_size,
      signed_file_object_etag = p_object_etag,
      signed_file_object_version_id = p_object_version_id
  WHERE consent.id = form.id;

  INSERT INTO public.audit_log (
    practice_id, user_id, action, entity_type, entity_id, changes
  ) VALUES (
    p_practice_id, NULL, 'record_signed_file', 'consent', form.id,
    pg_catalog.jsonb_build_object(
      'actorType', 'system',
      'provenance', 'legacy_signed_consent_repair',
      'fileId', p_file_id,
      'checksumSha256', p_checksum,
      'fileSizeBytes', p_expected_size,
      'objectStoredAt', p_object_stored_at
    )
  );

  -- Undoing a repair keeps its event, so a second repair may meet it again.
  INSERT INTO public.file_storage_events (
    practice_id, file_id, storage_target, event_key, operation_id, event_kind,
    previous_status, next_status, observed_checksum_sha256,
    expected_file_size_bytes, observed_file_size_bytes, object_etag,
    object_version_id
  ) VALUES (
    p_practice_id, p_file_id, 'primary',
    'primary:' || p_file_id::text || ':' || p_checksum || ':legacy-recorded',
    pg_catalog.gen_random_uuid(), 'primary_recorded', 'unverified',
    'available', p_checksum, p_expected_size, p_expected_size, p_object_etag,
    p_object_version_id
  )
  ON CONFLICT (event_key) DO NOTHING;

  RETURN true;
END
$fn$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.record_legacy_signed_consent_file(uuid,uuid,uuid,text,integer,text,timestamptz,text,text)
  FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.record_legacy_signed_consent_file(uuid,uuid,uuid,text,integer,text,timestamptz,text,text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.record_legacy_signed_consent_file(uuid,uuid,uuid,text,integer,text,timestamptz,text,text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'openpims_app') THEN
    GRANT EXECUTE ON FUNCTION public.record_legacy_signed_consent_file(uuid,uuid,uuid,text,integer,text,timestamptz,text,text) TO openpims_app;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS "assistant_registration_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"plan" jsonb,
	"client_match_ids" jsonb NOT NULL,
	"patient_match_ids" jsonb NOT NULL,
	"result_client_id" uuid,
	"result_patient_id" uuid,
	CONSTRAINT "assistant_registration_status_check" CHECK ("assistant_registration_drafts"."status" in ('pending', 'completed', 'superseded')),
	CONSTRAINT "assistant_registration_result_check" CHECK (("assistant_registration_drafts"."status" <> 'completed') or ("assistant_registration_drafts"."result_client_id" is not null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_document_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"plan" jsonb,
	"result" jsonb,
	CONSTRAINT "assistant_document_status_check" CHECK ("assistant_document_drafts"."status" in ('pending', 'completed', 'discarded'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"turns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "assistant_chats_turns_shape" CHECK (jsonb_typeof("assistant_chats"."turns") = 'array' and jsonb_array_length("assistant_chats"."turns") <= 50)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"ordinal" smallint NOT NULL,
	"kind" varchar(32) NOT NULL,
	"original_name" varchar(255),
	"storage_provider" varchar(32) NOT NULL,
	"storage_key" varchar(512),
	"mime_type" varchar(128) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"checksum_sha256" varchar(64) NOT NULL,
	"storage_status" varchar(32) DEFAULT 'pending_upload' NOT NULL,
	"object_version_id" varchar(255),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "assistant_artifacts_ordinal_check" CHECK ("assistant_artifacts"."ordinal" > 0 and "assistant_artifacts"."size_bytes" > 0),
	CONSTRAINT "assistant_artifacts_kind_check" CHECK ("assistant_artifacts"."kind" in ('image','pdf','document','audio')),
	CONSTRAINT "assistant_artifacts_checksum_sha_check" CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "assistant_artifacts_storage_status_check" CHECK ("assistant_artifacts"."storage_status" in ('pending_upload','available','failed','corrupt','cleanup_pending','deleted')),
	CONSTRAINT "assistant_artifacts_storage_status_available_check" CHECK ("assistant_artifacts"."storage_status" <> 'available' or num_nonnulls("assistant_artifacts"."storage_key","assistant_artifacts"."verified_at","assistant_artifacts"."expires_at") = 3),
	CONSTRAINT "assistant_artifacts_storage_status_deleted_check" CHECK (("assistant_artifacts"."storage_status" = 'deleted') = ("assistant_artifacts"."deleted_at" is not null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"task_id" uuid,
	"parent_event_id" uuid,
	"sequence" integer NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"actor_type" varchar(24) NOT NULL,
	"actor_id" uuid,
	"input_type" varchar(24),
	"content" text,
	"payload" jsonb,
	"task_revision" integer,
	"provider" varchar(64),
	"model" varchar(128),
	"external_message_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "assistant_events_sequence_check" CHECK ("assistant_events"."sequence" > 0 and "assistant_events"."task_revision" > 0),
	CONSTRAINT "assistant_events_actor_type_check" CHECK ("assistant_events"."actor_type" in ('user','assistant','provider','system') and ("assistant_events"."actor_type" <> 'user' or "assistant_events"."actor_id" is not null)),
	CONSTRAINT "assistant_events_task_revision_check" CHECK ("assistant_events"."task_revision" is null or "assistant_events"."task_id" is not null),
	CONSTRAINT "assistant_events_parent_event_id_check" CHECK ("assistant_events"."parent_event_id" <> "assistant_events"."id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"task_revision" integer NOT NULL,
	"operation_type" varchar(100) NOT NULL,
	"sequence" integer NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"status" varchar(32) DEFAULT 'pending' NOT NULL,
	"executed_by" uuid NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"result" jsonb,
	"entity_type" varchar(100),
	"entity_id" uuid,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_operations_sequence_check" CHECK ("assistant_operations"."sequence" > 0 and "assistant_operations"."task_revision" > 0 and "assistant_operations"."attempt_count" >= 0),
	CONSTRAINT "assistant_operations_allowed_status_check" CHECK ("assistant_operations"."status" in ('pending','executing','completed','failed','reconciling','cancelled')),
	CONSTRAINT "assistant_operations_request_hash_check" CHECK ("assistant_operations"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "assistant_operations_completed_check" CHECK ("assistant_operations"."status" <> 'completed' or "assistant_operations"."completed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_task_dependencies" (
	"practice_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"depends_on_task_id" uuid NOT NULL,
	"dependency_type" varchar(24) NOT NULL,
	"output_key" varchar(128),
	"input_key" varchar(128),
	"bound_revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_task_dependencies_task_id_check" CHECK ("assistant_task_dependencies"."task_id" <> "assistant_task_dependencies"."depends_on_task_id" and "assistant_task_dependencies"."bound_revision" > 0),
	CONSTRAINT "assistant_task_dependencies_input_key_check" CHECK (("assistant_task_dependencies"."input_key" is null) = ("assistant_task_dependencies"."output_key" is null) and ("assistant_task_dependencies"."dependency_type" = 'optional' or ("assistant_task_dependencies"."dependency_type" = 'data' and "assistant_task_dependencies"."input_key" is not null) or ("assistant_task_dependencies"."dependency_type" = 'required' and "assistant_task_dependencies"."input_key" is null)))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_task_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"task_revision" integer NOT NULL,
	"event_id" uuid NOT NULL,
	"artifact_id" uuid,
	"source_role" varchar(32) NOT NULL,
	"field_path" varchar(255),
	"locator" jsonb,
	"disposition" varchar(32),
	"file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_task_sources_task_revision_check" CHECK ("assistant_task_sources"."task_revision" > 0),
	CONSTRAINT "assistant_task_sources_source_role_check" CHECK ("assistant_task_sources"."source_role" in ('primary','supporting','correction','reference')),
	CONSTRAINT "assistant_task_sources_case_check" CHECK (case when "assistant_task_sources"."disposition" is null then "assistant_task_sources"."artifact_id" is null and "assistant_task_sources"."file_id" is null when "assistant_task_sources"."disposition" = 'reference' then "assistant_task_sources"."file_id" is not null when "assistant_task_sources"."disposition" = 'attach' then "assistant_task_sources"."artifact_id" is not null when "assistant_task_sources"."disposition" in ('extract_only','undecided') then "assistant_task_sources"."artifact_id" is not null and "assistant_task_sources"."file_id" is null else false end)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"origin_event_id" uuid NOT NULL,
	"kind" varchar(100) NOT NULL,
	"title" varchar(255) NOT NULL,
	"status" varchar(32) DEFAULT 'draft' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"client_id" uuid,
	"patient_id" uuid,
	"appointment_id" uuid,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output" jsonb,
	"validation" jsonb,
	"expected_version" jsonb,
	"schema_version" smallint DEFAULT 1 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "assistant_tasks_revision_check" CHECK ("assistant_tasks"."revision" > 0 and "assistant_tasks"."schema_version" > 0),
	CONSTRAINT "assistant_tasks_status_check" CHECK ("assistant_tasks"."status" in ('draft','blocked','needs_input','ready','approved','executing','completed','failed','reconciling','rejected','superseded','expired')),
	CONSTRAINT "assistant_tasks_appointment_id_check" CHECK ("assistant_tasks"."appointment_id" is null or "assistant_tasks"."patient_id" is not null),
	CONSTRAINT "assistant_tasks_num_nonnulls_check" CHECK ((num_nonnulls("assistant_tasks"."approved_by","assistant_tasks"."approved_at","assistant_tasks"."approved_revision") = 0 and "assistant_tasks"."status" <> 'approved') or (num_nonnulls("assistant_tasks"."approved_by","assistant_tasks"."approved_at","assistant_tasks"."approved_revision") = 3 and "assistant_tasks"."approved_revision" = "assistant_tasks"."revision"))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"practice_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"title" varchar(255),
	"channel" varchar(32) DEFAULT 'web' NOT NULL,
	"status" varchar(24) DEFAULT 'active' NOT NULL,
	"language" varchar(16) NOT NULL,
	"client_id" uuid,
	"patient_id" uuid,
	"appointment_id" uuid,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "assistant_threads_revision_check" CHECK ("assistant_threads"."revision" > 0),
	CONSTRAINT "assistant_threads_status_check" CHECK ("assistant_threads"."status" in ('active','closed','archived','expired')),
	CONSTRAINT "assistant_threads_appointment_id_check" CHECK ("assistant_threads"."appointment_id" is null or "assistant_threads"."patient_id" is not null)
);
--> statement-breakpoint
-- Composite foreign keys below require these unique indexes first.
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_artifacts_practice_thread_id_uq" ON "assistant_artifacts" USING btree ("practice_id","thread_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_events_practice_thread_id_uq" ON "assistant_events" USING btree ("practice_id","thread_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_tasks_practice_thread_id_uq" ON "assistant_tasks" USING btree ("practice_id","thread_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_threads_practice_id_uq" ON "assistant_threads" USING btree ("practice_id","id");--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_registration_drafts_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_registration_drafts" ADD CONSTRAINT "assistant_registration_drafts_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_registration_drafts_created_by_users_id_fk') THEN
    ALTER TABLE "assistant_registration_drafts" ADD CONSTRAINT "assistant_registration_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_registration_creator_tenant_fk') THEN
    ALTER TABLE "assistant_registration_drafts" ADD CONSTRAINT "assistant_registration_creator_tenant_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_document_drafts_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_document_drafts" ADD CONSTRAINT "assistant_document_drafts_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_document_drafts_created_by_users_id_fk') THEN
    ALTER TABLE "assistant_document_drafts" ADD CONSTRAINT "assistant_document_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_document_creator_tenant_fk') THEN
    ALTER TABLE "assistant_document_drafts" ADD CONSTRAINT "assistant_document_creator_tenant_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_chats_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_chats" ADD CONSTRAINT "assistant_chats_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_chats_created_by_users_id_fk') THEN
    ALTER TABLE "assistant_chats" ADD CONSTRAINT "assistant_chats_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_chats_creator_tenant_fk') THEN
    ALTER TABLE "assistant_chats" ADD CONSTRAINT "assistant_chats_creator_tenant_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_artifacts_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_artifacts" ADD CONSTRAINT "assistant_artifacts_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_artifacts_thread_id_fk') THEN
    ALTER TABLE "assistant_artifacts" ADD CONSTRAINT "assistant_artifacts_thread_id_fk" FOREIGN KEY ("practice_id","thread_id") REFERENCES "public"."assistant_threads"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_artifacts_event_id_fk') THEN
    ALTER TABLE "assistant_artifacts" ADD CONSTRAINT "assistant_artifacts_event_id_fk" FOREIGN KEY ("practice_id","thread_id","event_id") REFERENCES "public"."assistant_events"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_artifacts_uploaded_by_fk') THEN
    ALTER TABLE "assistant_artifacts" ADD CONSTRAINT "assistant_artifacts_uploaded_by_fk" FOREIGN KEY ("practice_id","uploaded_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_events_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_events" ADD CONSTRAINT "assistant_events_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_events_thread_id_fk') THEN
    ALTER TABLE "assistant_events" ADD CONSTRAINT "assistant_events_thread_id_fk" FOREIGN KEY ("practice_id","thread_id") REFERENCES "public"."assistant_threads"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_events_task_id_fk') THEN
    ALTER TABLE "assistant_events" ADD CONSTRAINT "assistant_events_task_id_fk" FOREIGN KEY ("practice_id","thread_id","task_id") REFERENCES "public"."assistant_tasks"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_events_parent_event_id_fk') THEN
    ALTER TABLE "assistant_events" ADD CONSTRAINT "assistant_events_parent_event_id_fk" FOREIGN KEY ("practice_id","thread_id","parent_event_id") REFERENCES "public"."assistant_events"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_events_actor_id_fk') THEN
    ALTER TABLE "assistant_events" ADD CONSTRAINT "assistant_events_actor_id_fk" FOREIGN KEY ("practice_id","actor_id") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_operations_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_operations" ADD CONSTRAINT "assistant_operations_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_operations_thread_id_fk') THEN
    ALTER TABLE "assistant_operations" ADD CONSTRAINT "assistant_operations_thread_id_fk" FOREIGN KEY ("practice_id","thread_id") REFERENCES "public"."assistant_threads"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_operations_task_id_fk') THEN
    ALTER TABLE "assistant_operations" ADD CONSTRAINT "assistant_operations_task_id_fk" FOREIGN KEY ("practice_id","thread_id","task_id") REFERENCES "public"."assistant_tasks"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_operations_executed_by_fk') THEN
    ALTER TABLE "assistant_operations" ADD CONSTRAINT "assistant_operations_executed_by_fk" FOREIGN KEY ("practice_id","executed_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_dependencies_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_task_dependencies" ADD CONSTRAINT "assistant_task_dependencies_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_dependencies_thread_id_fk') THEN
    ALTER TABLE "assistant_task_dependencies" ADD CONSTRAINT "assistant_task_dependencies_thread_id_fk" FOREIGN KEY ("practice_id","thread_id") REFERENCES "public"."assistant_threads"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_dependencies_task_id_fk') THEN
    ALTER TABLE "assistant_task_dependencies" ADD CONSTRAINT "assistant_task_dependencies_task_id_fk" FOREIGN KEY ("practice_id","thread_id","task_id") REFERENCES "public"."assistant_tasks"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_dependencies_depends_on_task_id_fk') THEN
    ALTER TABLE "assistant_task_dependencies" ADD CONSTRAINT "assistant_task_dependencies_depends_on_task_id_fk" FOREIGN KEY ("practice_id","thread_id","depends_on_task_id") REFERENCES "public"."assistant_tasks"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_sources_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_task_sources" ADD CONSTRAINT "assistant_task_sources_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_sources_thread_id_fk') THEN
    ALTER TABLE "assistant_task_sources" ADD CONSTRAINT "assistant_task_sources_thread_id_fk" FOREIGN KEY ("practice_id","thread_id") REFERENCES "public"."assistant_threads"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_sources_task_id_fk') THEN
    ALTER TABLE "assistant_task_sources" ADD CONSTRAINT "assistant_task_sources_task_id_fk" FOREIGN KEY ("practice_id","thread_id","task_id") REFERENCES "public"."assistant_tasks"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_sources_event_id_fk') THEN
    ALTER TABLE "assistant_task_sources" ADD CONSTRAINT "assistant_task_sources_event_id_fk" FOREIGN KEY ("practice_id","thread_id","event_id") REFERENCES "public"."assistant_events"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_sources_artifact_id_fk') THEN
    ALTER TABLE "assistant_task_sources" ADD CONSTRAINT "assistant_task_sources_artifact_id_fk" FOREIGN KEY ("practice_id","thread_id","artifact_id") REFERENCES "public"."assistant_artifacts"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_task_sources_file_id_fk') THEN
    ALTER TABLE "assistant_task_sources" ADD CONSTRAINT "assistant_task_sources_file_id_fk" FOREIGN KEY ("practice_id","file_id") REFERENCES "public"."files"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_thread_id_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_thread_id_fk" FOREIGN KEY ("practice_id","thread_id") REFERENCES "public"."assistant_threads"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_created_by_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_created_by_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_origin_event_id_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_origin_event_id_fk" FOREIGN KEY ("practice_id","thread_id","origin_event_id") REFERENCES "public"."assistant_events"("practice_id","thread_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_client_id_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_client_id_fk" FOREIGN KEY ("practice_id","client_id") REFERENCES "public"."clients"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_patient_id_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_patient_id_fk" FOREIGN KEY ("practice_id","patient_id") REFERENCES "public"."patients"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_appointment_id_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_appointment_id_fk" FOREIGN KEY ("practice_id","appointment_id") REFERENCES "public"."appointments"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_tasks_approved_by_fk') THEN
    ALTER TABLE "assistant_tasks" ADD CONSTRAINT "assistant_tasks_approved_by_fk" FOREIGN KEY ("practice_id","approved_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_threads_practice_id_practices_id_fk') THEN
    ALTER TABLE "assistant_threads" ADD CONSTRAINT "assistant_threads_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_threads_created_by_fk') THEN
    ALTER TABLE "assistant_threads" ADD CONSTRAINT "assistant_threads_created_by_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_threads_client_id_fk') THEN
    ALTER TABLE "assistant_threads" ADD CONSTRAINT "assistant_threads_client_id_fk" FOREIGN KEY ("practice_id","client_id") REFERENCES "public"."clients"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_threads_patient_id_fk') THEN
    ALTER TABLE "assistant_threads" ADD CONSTRAINT "assistant_threads_patient_id_fk" FOREIGN KEY ("practice_id","patient_id") REFERENCES "public"."patients"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_threads_appointment_id_fk') THEN
    ALTER TABLE "assistant_threads" ADD CONSTRAINT "assistant_threads_appointment_id_fk" FOREIGN KEY ("practice_id","appointment_id") REFERENCES "public"."appointments"("practice_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_registration_practice_id_uq" ON "assistant_registration_drafts" USING btree ("practice_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_registration_creator_idx" ON "assistant_registration_drafts" USING btree ("practice_id","created_by","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_document_practice_id_uq" ON "assistant_document_drafts" USING btree ("practice_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_document_creator_idx" ON "assistant_document_drafts" USING btree ("practice_id","created_by","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_chats_practice_id_uq" ON "assistant_chats" USING btree ("practice_id","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_chats_creator_idx" ON "assistant_chats" USING btree ("practice_id","created_by","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_artifacts_event_ordinal_uq" ON "assistant_artifacts" USING btree ("event_id","ordinal");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_artifacts_practice_storage_key_uq" ON "assistant_artifacts" USING btree ("practice_id","storage_key") WHERE "assistant_artifacts"."storage_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_artifacts_practice_checksum_sha256_ix" ON "assistant_artifacts" USING btree ("practice_id","checksum_sha256");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_artifacts_storage_status_expires_at_ix" ON "assistant_artifacts" USING btree ("storage_status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_events_thread_sequence_uq" ON "assistant_events" USING btree ("thread_id","sequence");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_events_task_created_at_ix" ON "assistant_events" USING btree ("task_id","created_at") WHERE "assistant_events"."task_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_events_parent_event_ix" ON "assistant_events" USING btree ("parent_event_id") WHERE "assistant_events"."parent_event_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_events_expires_at_ix" ON "assistant_events" USING btree ("expires_at") WHERE "assistant_events"."expires_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_events_practice_external_message_uq" ON "assistant_events" USING btree ("practice_id","external_message_id") WHERE "assistant_events"."external_message_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_operations_practice_idempotency_key_uq" ON "assistant_operations" USING btree ("practice_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_operations_task_task_revision_sequence_uq" ON "assistant_operations" USING btree ("task_id","task_revision","sequence");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_operations_status_updated_at_ix" ON "assistant_operations" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_operations_practice_entity_type_entity_ix" ON "assistant_operations" USING btree ("practice_id","entity_type","entity_id") WHERE "assistant_operations"."entity_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_task_dependencies_task_input_key_uq" ON "assistant_task_dependencies" USING btree ("task_id","input_key") WHERE "assistant_task_dependencies"."input_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assistant_task_dependencies_task_depends_on_task_uq" ON "assistant_task_dependencies" USING btree ("task_id","depends_on_task_id") WHERE "assistant_task_dependencies"."input_key" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_task_dependencies_depends_on_task_task_ix" ON "assistant_task_dependencies" USING btree ("depends_on_task_id","task_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_task_sources_task_task_revision_ix" ON "assistant_task_sources" USING btree ("task_id","task_revision");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_task_sources_artifact_ix" ON "assistant_task_sources" USING btree ("artifact_id") WHERE "assistant_task_sources"."artifact_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_task_sources_event_ix" ON "assistant_task_sources" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_task_sources_file_ix" ON "assistant_task_sources" USING btree ("file_id") WHERE "assistant_task_sources"."file_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_tasks_thread_sort_order_id_ix" ON "assistant_tasks" USING btree ("thread_id","sort_order","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_tasks_thread_status_ix" ON "assistant_tasks" USING btree ("thread_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_tasks_practice_patient_created_at_ix" ON "assistant_tasks" USING btree ("practice_id","patient_id","created_at") WHERE "assistant_tasks"."patient_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_tasks_practice_appointment_ix" ON "assistant_tasks" USING btree ("practice_id","appointment_id") WHERE "assistant_tasks"."appointment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_tasks_expires_at_ix" ON "assistant_tasks" USING btree ("expires_at") WHERE "assistant_tasks"."expires_at" IS NOT NULL AND "assistant_tasks"."status" IN ('draft','blocked','needs_input','ready','approved','failed');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_threads_practice_created_by_last_activity_at_ix" ON "assistant_threads" USING btree ("practice_id","created_by","last_activity_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_threads_practice_patient_ix" ON "assistant_threads" USING btree ("practice_id","patient_id") WHERE "assistant_threads"."patient_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_threads_practice_appointment_ix" ON "assistant_threads" USING btree ("practice_id","appointment_id") WHERE "assistant_threads"."appointment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_threads_expires_at_ix" ON "assistant_threads" USING btree ("expires_at") WHERE "assistant_threads"."expires_at" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE assistant_registration_drafts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON assistant_registration_drafts;
CREATE POLICY tenant_isolation ON assistant_registration_drafts
USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid)
WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE assistant_document_drafts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON assistant_document_drafts;
CREATE POLICY tenant_isolation ON assistant_document_drafts
USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid)
WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE assistant_chats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON assistant_chats;
CREATE POLICY tenant_isolation ON assistant_chats
USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid)
WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid);
--> statement-breakpoint
-- Tenant policy is also installed by db:rls. Restrictive ownership survives its refresh.
DO $workspace$
DECLARE
  tbl text;
  owner_filter text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['assistant_threads','assistant_events','assistant_tasks',
    'assistant_task_dependencies','assistant_artifacts','assistant_task_sources','assistant_operations']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', tbl);
    EXECUTE format($policy$CREATE POLICY tenant_isolation ON public.%I
      USING (current_setting('app.rls_bypass',true) = 'on'
        OR practice_id = nullif(current_setting('app.current_practice_id',true),'')::uuid)
      WITH CHECK (current_setting('app.rls_bypass',true) = 'on'
        OR practice_id = nullif(current_setting('app.current_practice_id',true),'')::uuid)$policy$, tbl);
    owner_filter := CASE WHEN tbl = 'assistant_threads'
      THEN $actor$created_by = nullif(current_setting('app.assistant_actor_id',true),'')::uuid$actor$
      ELSE format('EXISTS (SELECT 1 FROM public.assistant_threads t WHERE t.id = %I.thread_id AND t.practice_id = %I.practice_id)',tbl,tbl)
    END;
    EXECUTE format('DROP POLICY IF EXISTS assistant_owner ON public.%I', tbl);
    EXECUTE format($policy$CREATE POLICY assistant_owner ON public.%I AS RESTRICTIVE
      USING (current_setting('app.rls_bypass',true) = 'on' OR (%s))
      WITH CHECK (current_setting('app.rls_bypass',true) = 'on' OR (%s))$policy$,tbl,owner_filter,owner_filter);
  END LOOP;
END
$workspace$;
--> statement-breakpoint
-- Serialize graph edits even when two tabs simultaneously add opposing edges.
CREATE OR REPLACE FUNCTION public.assistant_validate_edge() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.assistant_threads SET revision = revision + 1, updated_at = now()
    WHERE id = NEW.thread_id AND practice_id = NEW.practice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Thread unavailable'; END IF;
  IF EXISTS (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.depends_on_task_id
      UNION
      SELECT d.depends_on_task_id FROM public.assistant_task_dependencies d
      JOIN ancestors a ON a.id = d.task_id
      WHERE d.thread_id = NEW.thread_id AND d.practice_id = NEW.practice_id
    ) SELECT 1 FROM ancestors WHERE id = NEW.task_id
  ) THEN RAISE EXCEPTION 'Cyclic assistant task dependency' USING ERRCODE = '23514'; END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS assistant_dependency_graph ON public.assistant_task_dependencies;
CREATE TRIGGER assistant_dependency_graph AFTER INSERT OR UPDATE ON public.assistant_task_dependencies
FOR EACH ROW EXECUTE FUNCTION public.assistant_validate_edge();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.assistant_validate_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'assistant_artifacts' THEN
    IF OLD.event_id <> NEW.event_id THEN RAISE EXCEPTION 'Artifact origin is immutable'; END IF;
  ELSIF NEW.artifact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.assistant_artifacts a WHERE a.id = NEW.artifact_id
      AND a.event_id = NEW.event_id AND a.thread_id = NEW.thread_id AND a.practice_id = NEW.practice_id
  ) THEN RAISE EXCEPTION 'Artifact origin mismatch' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS assistant_source_origin ON public.assistant_task_sources;
CREATE TRIGGER assistant_source_origin BEFORE INSERT OR UPDATE ON public.assistant_task_sources
FOR EACH ROW EXECUTE FUNCTION public.assistant_validate_source();
--> statement-breakpoint
DROP TRIGGER IF EXISTS assistant_artifact_origin ON public.assistant_artifacts;
CREATE TRIGGER assistant_artifact_origin BEFORE UPDATE OF event_id ON public.assistant_artifacts
FOR EACH ROW EXECUTE FUNCTION public.assistant_validate_source();


