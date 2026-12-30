ALTER TABLE "google_credentials" ADD COLUMN "credential_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "google_credentials" ADD COLUMN "refresh_lease_token" uuid;--> statement-breakpoint
ALTER TABLE "google_credentials" ADD COLUMN "refresh_lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "google_credentials" ADD CONSTRAINT "google_credentials_version_positive_check" CHECK ("google_credentials"."credential_version" > 0);--> statement-breakpoint
ALTER TABLE "google_credentials" ADD CONSTRAINT "google_credentials_refresh_lease_consistency_check" CHECK (
    (
      "google_credentials"."refresh_lease_token" IS NULL
      AND "google_credentials"."refresh_lease_expires_at" IS NULL
    )
    OR
    (
      "google_credentials"."refresh_lease_token" IS NOT NULL
      AND "google_credentials"."refresh_lease_expires_at" IS NOT NULL
    )
  );