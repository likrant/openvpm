CREATE TABLE "assistant_document_drafts" (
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
ALTER TABLE "assistant_document_drafts" ADD CONSTRAINT "assistant_document_drafts_practice_id_practices_id_fk" FOREIGN KEY ("practice_id") REFERENCES "public"."practices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_document_drafts" ADD CONSTRAINT "assistant_document_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_document_drafts" ADD CONSTRAINT "assistant_document_creator_tenant_fk" FOREIGN KEY ("practice_id","created_by") REFERENCES "public"."users"("practice_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_document_practice_id_uq" ON "assistant_document_drafts" USING btree ("practice_id","id");--> statement-breakpoint
CREATE INDEX "assistant_document_creator_idx" ON "assistant_document_drafts" USING btree ("practice_id","created_by","created_at");--> statement-breakpoint
ALTER TABLE assistant_document_drafts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON assistant_document_drafts
USING (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid)
WITH CHECK (coalesce(current_setting('app.rls_bypass', true), '') = 'on' OR practice_id = nullif(current_setting('app.current_practice_id', true), '')::uuid);
