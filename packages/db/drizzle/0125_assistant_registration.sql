CREATE TABLE "assistant_registration_drafts" (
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
ALTER TABLE "assistant_registration_drafts" ADD CONSTRAINT "assistant_registration_drafts_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_registration_drafts" ADD CONSTRAINT "assistant_registration_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_registration_drafts" ADD CONSTRAINT "assistant_registration_creator_tenant_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_registration_practice_id_uq" ON "assistant_registration_drafts" USING btree ("practice_id","id");--> statement-breakpoint
CREATE INDEX "assistant_registration_creator_idx" ON "assistant_registration_drafts" USING btree ("practice_id","created_by","created_at");--> statement-breakpoint
ALTER TABLE assistant_registration_drafts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON assistant_registration_drafts
USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid)
WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid);
