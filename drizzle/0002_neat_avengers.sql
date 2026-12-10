DROP INDEX "outbox_pending_available_idx";--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "claim_token" uuid;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "claimed_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "outbox_pending_available_idx" ON "outbox_events" USING btree ("available_at","claimed_until","created_at") WHERE "outbox_events"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_claim_consistency_check" CHECK (
        (
          "outbox_events"."claim_token" IS NULL
          AND "outbox_events"."claimed_until" IS NULL
        )
        OR
        (
          "outbox_events"."claim_token" IS NOT NULL
          AND "outbox_events"."claimed_until" IS NOT NULL
          AND "outbox_events"."status" = 'pending'
        )
      );