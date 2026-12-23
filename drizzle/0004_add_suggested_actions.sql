
CREATE TYPE "public"."suggested_action_status" AS ENUM(
  'pending',
  'prepared',
  'dismissed',
  'superseded'
);
--> statement-breakpoint

CREATE TYPE "public"."suggested_action_type" AS ENUM(
  'draft_reply',
  'schedule_meeting',
  'review'
);
--> statement-breakpoint

CREATE TABLE "suggested_actions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL,
  "google_account_id" uuid NOT NULL,
  "email_id" uuid NOT NULL,
  "analysis_id" uuid NOT NULL,
  "suggestion_index" integer NOT NULL,
  "responsibility_id" uuid,
  "type" "suggested_action_type" NOT NULL,
  "title" text NOT NULL,
  "reason" text NOT NULL,
  "proposal" jsonb NOT NULL,
  "status" "suggested_action_status" DEFAULT 'pending' NOT NULL,
  "pending_action_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,

  CONSTRAINT "suggested_actions_analysis_index_unique"
    UNIQUE("analysis_id", "suggestion_index"),

  CONSTRAINT "suggested_actions_pending_action_unique"
    UNIQUE("pending_action_id"),

  CONSTRAINT "suggested_actions_index_nonnegative_check"
    CHECK ("suggestion_index" >= 0),

  CONSTRAINT "suggested_actions_title_nonempty_check"
    CHECK (length(trim("title")) > 0),

  CONSTRAINT "suggested_actions_reason_nonempty_check"
    CHECK (length(trim("reason")) > 0),

  CONSTRAINT "suggested_actions_proposal_type_check"
    CHECK (
      "proposal"->>'type' = "type"::text
      AND "proposal"->>'version' = '1'
    ),

  CONSTRAINT "suggested_actions_review_not_prepared_check"
    CHECK ("type" <> 'review' OR "status" <> 'prepared'),

  CONSTRAINT "suggested_actions_prepared_link_check"
    CHECK (
      (
        "status" = 'prepared'
        AND "pending_action_id" IS NOT NULL
      )
      OR
      (
        "status" <> 'prepared'
        AND "pending_action_id" IS NULL
      )
    )
);
--> statement-breakpoint

-- Create referenced unique constraints before adding foreign keys.
ALTER TABLE "pending_actions"
ADD CONSTRAINT "pending_actions_id_owner_account_unique"
UNIQUE("id", "user_id", "google_account_id");
--> statement-breakpoint

ALTER TABLE "email_analyses"
ADD CONSTRAINT "email_analyses_id_email_unique"
UNIQUE("id", "email_id");
--> statement-breakpoint

-- Add foreign key constraints.
ALTER TABLE "suggested_actions"
ADD CONSTRAINT "suggested_actions_analysis_email_fk"
FOREIGN KEY ("analysis_id", "email_id")
REFERENCES "public"."email_analyses"("id", "email_id")
ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "suggested_actions"
ADD CONSTRAINT "suggested_actions_email_account_fk"
FOREIGN KEY ("email_id", "google_account_id")
REFERENCES "public"."emails"("id", "google_account_id")
ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "suggested_actions"
ADD CONSTRAINT "suggested_actions_account_user_fk"
FOREIGN KEY ("google_account_id", "user_id")
REFERENCES "public"."google_accounts"("id", "user_id")
ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "suggested_actions"
ADD CONSTRAINT "suggested_actions_responsibility_owner_fk"
FOREIGN KEY ("responsibility_id", "user_id", "google_account_id")
REFERENCES "public"."responsibilities"("id", "user_id", "google_account_id")
ON DELETE no action ON UPDATE no action;
--> statement-breakpoint

ALTER TABLE "suggested_actions"
ADD CONSTRAINT "suggested_actions_pending_action_owner_fk"
FOREIGN KEY ("pending_action_id", "user_id", "google_account_id")
REFERENCES "public"."pending_actions"("id", "user_id", "google_account_id")
ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint

-- Add indexes.
CREATE INDEX "suggested_actions_user_status_created_idx"
ON "suggested_actions" USING btree ("user_id", "status", "created_at");
--> statement-breakpoint

CREATE INDEX "suggested_actions_email_created_idx"
ON "suggested_actions" USING btree ("email_id", "created_at");
--> statement-breakpoint

CREATE INDEX "suggested_actions_analysis_status_idx"
ON "suggested_actions" USING btree ("analysis_id", "status");
--> statement-breakpoint

CREATE INDEX "suggested_actions_responsibility_idx"
ON "suggested_actions" USING btree ("responsibility_id");
