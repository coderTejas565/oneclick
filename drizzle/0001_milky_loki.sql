CREATE TYPE "public"."email_analysis_status" AS ENUM('queued', 'processing', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."responsibility_deadline_type" AS ENUM('explicit', 'inferred', 'none');--> statement-breakpoint
CREATE TYPE "public"."responsibility_owner_type" AS ENUM('user', 'other', 'unclear');--> statement-breakpoint
CREATE TYPE "public"."responsibility_priority" AS ENUM('low', 'medium', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."responsibility_status" AS ENUM('open', 'completed', 'dismissed', 'deferred', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."outbox_status" AS ENUM('pending', 'delivered');--> statement-breakpoint
CREATE TABLE "email_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email_id" uuid NOT NULL,
	"run_number" integer NOT NULL,
	"status" "email_analysis_status" DEFAULT 'queued' NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"category" text,
	"priority" text,
	"summary" text,
	"result" jsonb,
	"confidence" real,
	"model_provider" text NOT NULL,
	"model_name" text NOT NULL,
	"prompt_version" text NOT NULL,
	"error_code" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_analyses_email_run_unique" UNIQUE("email_id","run_number"),
	CONSTRAINT "email_analyses_run_number_positive_check" CHECK ("email_analyses"."run_number" > 0),
	CONSTRAINT "email_analyses_confidence_check" CHECK (
        "email_analyses"."confidence" IS NULL
        OR ("email_analyses"."confidence" >= 0 AND "email_analyses"."confidence" <= 1)
      ),
	CONSTRAINT "email_analyses_current_succeeded_check" CHECK ("email_analyses"."is_current" = false OR "email_analyses"."status" = 'succeeded'),
	CONSTRAINT "email_analyses_completion_time_check" CHECK (
        "email_analyses"."completed_at" IS NULL
        OR (
          "email_analyses"."started_at" IS NOT NULL
          AND "email_analyses"."completed_at" >= "email_analyses"."started_at"
        )
      )
);
--> statement-breakpoint
CREATE TABLE "responsibilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"google_account_id" uuid NOT NULL,
	"email_id" uuid,
	"origin_analysis_id" uuid,
	"last_seen_analysis_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"owner_type" "responsibility_owner_type" DEFAULT 'unclear' NOT NULL,
	"owner_name" text,
	"priority" "responsibility_priority" DEFAULT 'medium' NOT NULL,
	"deadline_at" timestamp with time zone,
	"deadline_text" text,
	"deadline_type" "responsibility_deadline_type" DEFAULT 'none' NOT NULL,
	"status" "responsibility_status" DEFAULT 'open' NOT NULL,
	"deferred_until" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"is_user_edited" boolean DEFAULT false NOT NULL,
	"source_subject" text,
	"source_sender" text,
	"source_received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "responsibilities_id_user_account_unique" UNIQUE("id","user_id","google_account_id"),
	CONSTRAINT "responsibilities_completion_time_check" CHECK (
        ("responsibilities"."status" = 'completed' AND "responsibilities"."completed_at" IS NOT NULL)
        OR
        ("responsibilities"."status" <> 'completed' AND "responsibilities"."completed_at" IS NULL)
      ),
	CONSTRAINT "responsibilities_dismissal_time_check" CHECK (
        ("responsibilities"."status" = 'dismissed' AND "responsibilities"."dismissed_at" IS NOT NULL)
        OR
        ("responsibilities"."status" <> 'dismissed' AND "responsibilities"."dismissed_at" IS NULL)
      ),
	CONSTRAINT "responsibilities_deferred_time_check" CHECK (
        "responsibilities"."status" <> 'deferred'
        OR "responsibilities"."deferred_until" IS NOT NULL
      ),
	CONSTRAINT "responsibilities_deadline_type_check" CHECK (
        ("responsibilities"."deadline_type" = 'none' AND "responsibilities"."deadline_at" IS NULL)
        OR
        ("responsibilities"."deadline_type" IN ('explicit', 'inferred'))
      )
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_name" text NOT NULL,
	"payload" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" "outbox_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_events_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "outbox_attempts_nonnegative_check" CHECK ("outbox_events"."attempts" >= 0),
	CONSTRAINT "outbox_delivery_timestamp_check" CHECK (
        ("outbox_events"."status" = 'delivered' AND "outbox_events"."delivered_at" IS NOT NULL)
        OR
        ("outbox_events"."status" = 'pending' AND "outbox_events"."delivered_at" IS NULL)
      )
);
--> statement-breakpoint
ALTER TABLE "emails" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pending_actions" ADD COLUMN "responsibility_id" uuid;--> statement-breakpoint
ALTER TABLE "pending_actions" ADD COLUMN "original_payload" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "email_analyses" ADD CONSTRAINT "email_analyses_email_id_emails_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."emails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibilities" ADD CONSTRAINT "responsibilities_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibilities" ADD CONSTRAINT "responsibilities_email_id_emails_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."emails"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibilities" ADD CONSTRAINT "responsibilities_origin_analysis_id_email_analyses_id_fk" FOREIGN KEY ("origin_analysis_id") REFERENCES "public"."email_analyses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibilities" ADD CONSTRAINT "responsibilities_last_seen_analysis_id_email_analyses_id_fk" FOREIGN KEY ("last_seen_analysis_id") REFERENCES "public"."email_analyses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "responsibilities" ADD CONSTRAINT "responsibilities_account_user_fk" FOREIGN KEY ("google_account_id","user_id") REFERENCES "public"."google_accounts"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_analyses_current_email_unique" ON "email_analyses" USING btree ("email_id") WHERE "email_analyses"."is_current" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "email_analyses_active_email_unique" ON "email_analyses" USING btree ("email_id") WHERE "email_analyses"."status" IN ('queued', 'processing');--> statement-breakpoint
CREATE INDEX "email_analyses_email_created_idx" ON "email_analyses" USING btree ("email_id","created_at");--> statement-breakpoint
CREATE INDEX "email_analyses_status_created_idx" ON "email_analyses" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "responsibilities_user_status_idx" ON "responsibilities" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "responsibilities_account_status_idx" ON "responsibilities" USING btree ("google_account_id","status");--> statement-breakpoint
CREATE INDEX "responsibilities_email_idx" ON "responsibilities" USING btree ("email_id");--> statement-breakpoint
CREATE INDEX "responsibilities_deadline_idx" ON "responsibilities" USING btree ("user_id","deadline_at");--> statement-breakpoint
CREATE INDEX "responsibilities_deferred_idx" ON "responsibilities" USING btree ("status","deferred_until");--> statement-breakpoint
CREATE INDEX "outbox_pending_available_idx" ON "outbox_events" USING btree ("available_at","created_at") WHERE "outbox_events"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_responsibility_owner_fk" FOREIGN KEY ("responsibility_id","user_id","google_account_id") REFERENCES "public"."responsibilities"("id","user_id","google_account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_id_account_unique" UNIQUE("id","google_account_id");