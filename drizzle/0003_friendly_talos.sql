ALTER TABLE "email_analyses" ADD COLUMN "claim_token" uuid;--> statement-breakpoint
ALTER TABLE "email_analyses" ADD COLUMN "claimed_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "email_analyses_processing_lease_idx" ON "email_analyses" USING btree ("claimed_until") WHERE "email_analyses"."status" = 'processing';--> statement-breakpoint
ALTER TABLE "email_analyses" ADD CONSTRAINT "email_analyses_claim_consistency_check" CHECK (
    (
      "email_analyses"."claim_token" IS NULL
      AND "email_analyses"."claimed_until" IS NULL
    )
    OR
    (
      "email_analyses"."claim_token" IS NOT NULL
      AND "email_analyses"."claimed_until" IS NOT NULL
      AND "email_analyses"."status" = 'processing'
    )
  );