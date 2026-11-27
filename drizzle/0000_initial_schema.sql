CREATE TYPE "public"."google_account_status" AS ENUM('connected', 'disconnected', 'reauth_required');--> statement-breakpoint
CREATE TYPE "public"."calendar_event_status" AS ENUM('confirmed', 'tentative');--> statement-breakpoint
CREATE TYPE "public"."sync_resource_type" AS ENUM('gmail', 'calendar');--> statement-breakpoint
CREATE TYPE "public"."sync_run_status" AS ENUM('running', 'succeeded', 'partial', 'failed');--> statement-breakpoint
CREATE TYPE "public"."sync_status" AS ENUM('idle', 'running', 'failed', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."action_source" AS ENUM('user', 'ai');--> statement-breakpoint
CREATE TYPE "public"."action_type" AS ENUM('send_email_reply', 'create_calendar_event');--> statement-breakpoint
CREATE TYPE "public"."execution_status" AS ENUM('started', 'succeeded', 'failed', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."pending_action_status" AS ENUM('pending_approval', 'approved', 'rejected', 'executing', 'succeeded', 'failed', 'unknown', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."audit_actor_type" AS ENUM('user', 'system');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "google_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"google_subject" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"status" "google_account_status" DEFAULT 'connected' NOT NULL,
	"granted_scopes" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_accounts_user_subject_unique" UNIQUE("user_id","google_subject"),
	CONSTRAINT "google_accounts_id_user_unique" UNIQUE("id","user_id"),
	CONSTRAINT "google_accounts_disconnected_at_check" CHECK (
        (
          "google_accounts"."status" = 'disconnected'
          AND "google_accounts"."disconnected_at" IS NOT NULL
        )
        OR
        (
          "google_accounts"."status" <> 'disconnected'
          AND "google_accounts"."disconnected_at" IS NULL
        )
      )
);
--> statement-breakpoint
CREATE TABLE "google_credentials" (
	"google_account_id" uuid PRIMARY KEY NOT NULL,
	"ciphertext" "bytea" NOT NULL,
	"nonce" "bytea" NOT NULL,
	"auth_tag" "bytea" NOT NULL,
	"encryption_key_version" integer NOT NULL,
	"access_token_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_credentials_nonce_length_check" CHECK (octet_length("google_credentials"."nonce") = 12),
	CONSTRAINT "google_credentials_auth_tag_length_check" CHECK (octet_length("google_credentials"."auth_tag") = 16),
	CONSTRAINT "google_credentials_key_version_check" CHECK ("google_credentials"."encryption_key_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "google_calendars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"provider_calendar_id" text NOT NULL,
	"summary" text NOT NULL,
	"description" text,
	"time_zone" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"access_role" text NOT NULL,
	"selected_for_sync" boolean DEFAULT true NOT NULL,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_calendars_account_provider_unique" UNIQUE("google_account_id","provider_calendar_id"),
	CONSTRAINT "google_calendars_id_account_unique" UNIQUE("id","google_account_id")
);
--> statement-breakpoint
CREATE TABLE "email_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"provider_thread_id" text NOT NULL,
	"subject" text,
	"snippet" text,
	"latest_message_at" timestamp with time zone,
	"message_count" integer DEFAULT 0 NOT NULL,
	"provider_history_id" text,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_threads_account_provider_unique" UNIQUE("google_account_id","provider_thread_id"),
	CONSTRAINT "email_threads_id_account_unique" UNIQUE("id","google_account_id"),
	CONSTRAINT "email_threads_message_count_nonnegative_check" CHECK ("email_threads"."message_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"provider_message_id" text NOT NULL,
	"from_address" jsonb NOT NULL,
	"to_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cc_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"bcc_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reply_to_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subject" text,
	"snippet" text,
	"body_text" text,
	"received_at" timestamp with time zone NOT NULL,
	"labels" text[] DEFAULT ARRAY[]::text[] NOT NULL,
	"is_unread" boolean DEFAULT false NOT NULL,
	"is_starred" boolean DEFAULT false NOT NULL,
	"has_attachments" boolean DEFAULT false NOT NULL,
	"provider_history_id" text,
	"provider_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "emails_account_provider_unique" UNIQUE("google_account_id","provider_message_id")
);
--> statement-breakpoint
CREATE TABLE "email_classifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email_id" uuid NOT NULL,
	"category" text NOT NULL,
	"priority" text NOT NULL,
	"summary" text,
	"action_required" boolean DEFAULT false NOT NULL,
	"suggested_action" text,
	"confidence" real,
	"model_provider" text NOT NULL,
	"model_name" text NOT NULL,
	"prompt_version" text NOT NULL,
	"metadata" jsonb,
	"classified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_classifications_email_id_unique" UNIQUE("email_id"),
	CONSTRAINT "email_classifications_confidence_range_check" CHECK (
    "email_classifications"."confidence" IS NULL
    OR "email_classifications"."confidence" BETWEEN 0 AND 1
  )
);
--> statement-breakpoint
CREATE TABLE "email_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email_id" uuid NOT NULL,
	"provider_attachment_id" text NOT NULL,
	"filename" text NOT NULL,
	"mime_type" text,
	"size_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_attachments_email_provider_unique" UNIQUE("email_id","provider_attachment_id"),
	CONSTRAINT "email_attachments_size_nonnegative_check" CHECK ("email_attachments"."size_bytes" IS NULL OR "email_attachments"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"calendar_id" uuid NOT NULL,
	"provider_event_id" text NOT NULL,
	"summary" text,
	"description" text,
	"location" text,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"start_time_zone" text,
	"end_time_zone" text,
	"start_date" date,
	"end_date" date,
	"status" "calendar_event_status" DEFAULT 'confirmed' NOT NULL,
	"organizer" jsonb,
	"attendees" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recurring_event_id" text,
	"original_start_time" jsonb,
	"etag" text,
	"provider_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_events_provider_unique" UNIQUE("google_account_id","calendar_id","provider_event_id"),
	CONSTRAINT "calendar_events_valid_time_range_check" CHECK (
        (
          "calendar_events"."start_at" IS NOT NULL
          AND "calendar_events"."end_at" IS NOT NULL
          AND "calendar_events"."start_date" IS NULL
          AND "calendar_events"."end_date" IS NULL
          AND "calendar_events"."start_at" < "calendar_events"."end_at"
        )
        OR
        (
          "calendar_events"."start_at" IS NULL
          AND "calendar_events"."end_at" IS NULL
          AND "calendar_events"."start_date" IS NOT NULL
          AND "calendar_events"."end_date" IS NOT NULL
          AND "calendar_events"."start_date" < "calendar_events"."end_date"
        )
      )
);
--> statement-breakpoint
CREATE TABLE "calendar_event_tombstones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"calendar_id" uuid NOT NULL,
	"provider_event_id" text NOT NULL,
	"recurring_event_id" text NOT NULL,
	"original_start_time" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_tombstones_calendar_provider_unique" UNIQUE("calendar_id","provider_event_id"),
	CONSTRAINT "calendar_event_tombstones_original_start_time_check" CHECK (
        (
          "calendar_event_tombstones"."original_start_time"->>'date' IS NOT NULL
          AND "calendar_event_tombstones"."original_start_time"->>'dateTime' IS NULL
        )
        OR
        (
          "calendar_event_tombstones"."original_start_time"->>'date' IS NULL
          AND "calendar_event_tombstones"."original_start_time"->>'dateTime' IS NOT NULL
        )
      )
);
--> statement-breakpoint
CREATE TABLE "sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"resource_type" "sync_resource_type" NOT NULL,
	"resource_key" text NOT NULL,
	"status" "sync_run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"items_discovered" integer DEFAULT 0 NOT NULL,
	"items_processed" integer DEFAULT 0 NOT NULL,
	"items_failed" integer DEFAULT 0 NOT NULL,
	"error_code" text,
	"metadata" jsonb,
	CONSTRAINT "sync_runs_counters_nonnegative_check" CHECK (
    "sync_runs"."items_discovered" >= 0
    AND "sync_runs"."items_processed" >= 0
    AND "sync_runs"."items_failed" >= 0
  ),
	CONSTRAINT "sync_runs_finished_at_check" CHECK (
    "sync_runs"."finished_at" IS NULL
    OR "sync_runs"."finished_at" >= "sync_runs"."started_at"
  )
);
--> statement-breakpoint
CREATE TABLE "sync_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_account_id" uuid NOT NULL,
	"resource_type" "sync_resource_type" NOT NULL,
	"resource_key" text NOT NULL,
	"sync_cursor" text,
	"status" "sync_status" DEFAULT 'idle' NOT NULL,
	"initial_sync_completed_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_states_account_resource_unique" UNIQUE("google_account_id","resource_type","resource_key"),
	CONSTRAINT "sync_states_running_lease_check" CHECK (
    (
      "sync_states"."status" = 'running'
      AND "sync_states"."lease_token" IS NOT NULL
      AND "sync_states"."lease_expires_at" IS NOT NULL
    )
    OR
    (
      "sync_states"."status" <> 'running'
      AND "sync_states"."lease_token" IS NULL
      AND "sync_states"."lease_expires_at" IS NULL
    )
  )
);
--> statement-breakpoint
CREATE TABLE "action_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pending_action_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"status" "execution_status" DEFAULT 'started' NOT NULL,
	"provider_resource_id" text,
	"error_code" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "action_executions_attempt_unique" UNIQUE("pending_action_id","attempt_number"),
	CONSTRAINT "action_executions_attempt_number_check" CHECK ("action_executions"."attempt_number" > 0),
	CONSTRAINT "action_executions_finished_at_check" CHECK (
    "action_executions"."finished_at" IS NULL
    OR "action_executions"."finished_at" >= "action_executions"."started_at"
  )
);
--> statement-breakpoint
CREATE TABLE "pending_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"google_account_id" uuid NOT NULL,
	"action_type" "action_type" NOT NULL,
	"source" "action_source" NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_version" integer DEFAULT 1 NOT NULL,
	"status" "pending_action_status" DEFAULT 'pending_approval' NOT NULL,
	"idempotency_key" text NOT NULL,
	"expires_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pending_actions_user_idempotency_unique" UNIQUE("user_id","idempotency_key"),
	CONSTRAINT "pending_actions_payload_version_check" CHECK ("pending_actions"."payload_version" > 0),
	CONSTRAINT "pending_actions_approval_decision_check" CHECK (
    NOT (
      "pending_actions"."approved_at" IS NOT NULL
      AND "pending_actions"."rejected_at" IS NOT NULL
    )
  ),
	CONSTRAINT "pending_actions_status_decision_check" CHECK (
    (
      "pending_actions"."status" IN (
        'approved',
        'executing',
        'succeeded',
        'failed',
        'unknown'
      )
      AND "pending_actions"."approved_at" IS NOT NULL
      AND "pending_actions"."rejected_at" IS NULL
    )
    OR
    (
      "pending_actions"."status" = 'rejected'
      AND "pending_actions"."rejected_at" IS NOT NULL
      AND "pending_actions"."approved_at" IS NULL
    )
    OR
    (
    "pending_actions"."status" = 'pending_approval'
    AND "pending_actions"."approved_at" IS NULL
    AND "pending_actions"."rejected_at" IS NULL
    )
    OR
    (
    "pending_actions"."status" IN ('expired', 'cancelled')
    AND "pending_actions"."rejected_at" IS NULL
    )
    )
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"google_account_id" uuid,
	"actor_type" "audit_actor_type" NOT NULL,
	"action_type" text NOT NULL,
	"resource_type" text,
	"resource_id" text,
	"metadata" jsonb,
	"request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_accounts" ADD CONSTRAINT "google_accounts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_credentials" ADD CONSTRAINT "google_credentials_google_account_id_google_accounts_id_fk" FOREIGN KEY ("google_account_id") REFERENCES "public"."google_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_calendars" ADD CONSTRAINT "google_calendars_google_account_id_google_accounts_id_fk" FOREIGN KEY ("google_account_id") REFERENCES "public"."google_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_threads" ADD CONSTRAINT "email_threads_google_account_id_google_accounts_id_fk" FOREIGN KEY ("google_account_id") REFERENCES "public"."google_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_thread_account_fk" FOREIGN KEY ("thread_id","google_account_id") REFERENCES "public"."email_threads"("id","google_account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_classifications" ADD CONSTRAINT "email_classifications_email_id_emails_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."emails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_attachments" ADD CONSTRAINT "email_attachments_email_id_emails_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."emails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_calendar_account_fk" FOREIGN KEY ("calendar_id","google_account_id") REFERENCES "public"."google_calendars"("id","google_account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_tombstones" ADD CONSTRAINT "calendar_event_tombstones_calendar_account_fk" FOREIGN KEY ("calendar_id","google_account_id") REFERENCES "public"."google_calendars"("id","google_account_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_google_account_id_google_accounts_id_fk" FOREIGN KEY ("google_account_id") REFERENCES "public"."google_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_states" ADD CONSTRAINT "sync_states_google_account_id_google_accounts_id_fk" FOREIGN KEY ("google_account_id") REFERENCES "public"."google_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "action_executions" ADD CONSTRAINT "action_executions_pending_action_id_pending_actions_id_fk" FOREIGN KEY ("pending_action_id") REFERENCES "public"."pending_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_account_user_fk" FOREIGN KEY ("google_account_id","user_id") REFERENCES "public"."google_accounts"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_google_account_id_google_accounts_id_fk" FOREIGN KEY ("google_account_id") REFERENCES "public"."google_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "google_accounts_user_status_idx" ON "google_accounts" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "google_accounts_google_subject_idx" ON "google_accounts" USING btree ("google_subject");--> statement-breakpoint
CREATE UNIQUE INDEX "google_calendars_one_primary_per_account_idx" ON "google_calendars" USING btree ("google_account_id") WHERE "google_calendars"."is_primary" = true;--> statement-breakpoint
CREATE INDEX "google_calendars_account_idx" ON "google_calendars" USING btree ("google_account_id");--> statement-breakpoint
CREATE INDEX "google_calendars_sync_selection_idx" ON "google_calendars" USING btree ("google_account_id","selected_for_sync");--> statement-breakpoint
CREATE INDEX "email_threads_account_latest_idx" ON "email_threads" USING btree ("google_account_id","latest_message_at");--> statement-breakpoint
CREATE INDEX "emails_account_received_idx" ON "emails" USING btree ("google_account_id","received_at");--> statement-breakpoint
CREATE INDEX "emails_account_unread_received_idx" ON "emails" USING btree ("google_account_id","is_unread","received_at");--> statement-breakpoint
CREATE INDEX "emails_thread_received_idx" ON "emails" USING btree ("thread_id","received_at");--> statement-breakpoint
CREATE INDEX "email_classifications_category_idx" ON "email_classifications" USING btree ("category");--> statement-breakpoint
CREATE INDEX "email_classifications_priority_idx" ON "email_classifications" USING btree ("priority");--> statement-breakpoint
CREATE INDEX "email_attachments_email_idx" ON "email_attachments" USING btree ("email_id");--> statement-breakpoint
CREATE INDEX "calendar_events_calendar_start_at_idx" ON "calendar_events" USING btree ("calendar_id","start_at");--> statement-breakpoint
CREATE INDEX "calendar_events_calendar_start_date_idx" ON "calendar_events" USING btree ("calendar_id","start_date");--> statement-breakpoint
CREATE INDEX "calendar_events_account_idx" ON "calendar_events" USING btree ("google_account_id");--> statement-breakpoint
CREATE INDEX "calendar_event_tombstones_account_idx" ON "calendar_event_tombstones" USING btree ("google_account_id");--> statement-breakpoint
CREATE INDEX "calendar_event_tombstones_recurring_event_idx" ON "calendar_event_tombstones" USING btree ("calendar_id","recurring_event_id");--> statement-breakpoint
CREATE INDEX "sync_runs_account_started_idx" ON "sync_runs" USING btree ("google_account_id","started_at");--> statement-breakpoint
CREATE INDEX "sync_runs_status_idx" ON "sync_runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sync_states_status_next_sync_idx" ON "sync_states" USING btree ("status","next_sync_at");--> statement-breakpoint
CREATE INDEX "sync_states_account_idx" ON "sync_states" USING btree ("google_account_id");--> statement-breakpoint
CREATE INDEX "action_executions_action_idx" ON "action_executions" USING btree ("pending_action_id");--> statement-breakpoint
CREATE INDEX "pending_actions_user_status_created_idx" ON "pending_actions" USING btree ("user_id","status","created_at");--> statement-breakpoint
CREATE INDEX "pending_actions_account_idx" ON "pending_actions" USING btree ("google_account_id");--> statement-breakpoint
CREATE INDEX "audit_logs_user_created_idx" ON "audit_logs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_account_created_idx" ON "audit_logs" USING btree ("google_account_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_action_type_idx" ON "audit_logs" USING btree ("action_type");--> statement-breakpoint
CREATE INDEX "audit_logs_request_id_idx" ON "audit_logs" USING btree ("request_id");