import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  real,
  boolean,
  timestamp,
  jsonb,
  index,
  unique,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";

import { emails } from "./email-schema";

export const emailAnalysisStatusEnum = pgEnum("email_analysis_status", [
  "queued",
  "processing",
  "succeeded",
  "failed",
]);

export const emailAnalyses = pgTable(
  "email_analyses",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    emailId: uuid("email_id")
      .notNull()
      .references(() => emails.id, { onDelete: "cascade" }),

    // Increments for every analysis run on this email.
    runNumber: integer("run_number").notNull(),

    status: emailAnalysisStatusEnum("status").notNull().default("queued"),

    // Only one successful analysis is current for an email.
    isCurrent: boolean("is_current").notNull().default(false),

    category: text("category"),
    priority: text("priority"),
    summary: text("summary"),

    // Complete validated structured model output.
    result: jsonb("result").$type<Record<string, unknown>>(),

    confidence: real("confidence"),

    modelProvider: text("model_provider").notNull(),
    modelName: text("model_name").notNull(),
    promptVersion: text("prompt_version").notNull(),

    // Store safe error codes, never raw email content or credentials.
    errorCode: text("error_code"),

    startedAt: timestamp("started_at", { withTimezone: true }),

    claimToken: uuid("claim_token"),

    claimedUntil: timestamp("claimed_until", {
      withTimezone: true,
    }),

    completedAt: timestamp("completed_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique("email_analyses_email_run_unique").on(
      table.emailId,
      table.runNumber,
    ),

    unique("email_analyses_id_email_unique").on(table.id, table.emailId),

    // An email can have at most one current successful analysis.
    uniqueIndex("email_analyses_current_email_unique")
      .on(table.emailId)
      .where(sql`${table.isCurrent} = true`),

    // Prevent two independent analysis runs from being active
    // for the same email at the same time.
    uniqueIndex("email_analyses_active_email_unique")
      .on(table.emailId)
      .where(sql`${table.status} IN ('queued', 'processing')`),

    index("email_analyses_email_created_idx").on(
      table.emailId,
      table.createdAt,
    ),

    index("email_analyses_status_created_idx").on(
      table.status,
      table.createdAt,
    ),

    index("email_analyses_processing_lease_idx")
      .on(table.claimedUntil)
      .where(sql`${table.status} = 'processing'`),

    check(
      "email_analyses_claim_consistency_check",
      sql`
    (
      ${table.claimToken} IS NULL
      AND ${table.claimedUntil} IS NULL
    )
    OR
    (
      ${table.claimToken} IS NOT NULL
      AND ${table.claimedUntil} IS NOT NULL
      AND ${table.status} = 'processing'
    )
  `,
    ),

    check(
      "email_analyses_run_number_positive_check",
      sql`${table.runNumber} > 0`,
    ),

    check(
      "email_analyses_confidence_check",
      sql`
        ${table.confidence} IS NULL
        OR (${table.confidence} >= 0 AND ${table.confidence} <= 1)
      `,
    ),

    check(
      "email_analyses_current_succeeded_check",
      sql`${table.isCurrent} = false OR ${table.status} = 'succeeded'`,
    ),

    check(
      "email_analyses_completion_time_check",
      sql`
        ${table.completedAt} IS NULL
        OR (
          ${table.startedAt} IS NOT NULL
          AND ${table.completedAt} >= ${table.startedAt}
        )
      `,
    ),
  ],
);

export const emailAnalysesRelations = relations(emailAnalyses, ({ one }) => ({
  email: one(emails, {
    fields: [emailAnalyses.emailId],
    references: [emails.id],
  }),
}));
