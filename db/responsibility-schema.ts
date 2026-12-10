import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  boolean,
  timestamp,
  index,
  unique,
  check,
  foreignKey,
} from "drizzle-orm/pg-core";

import { user } from "./auth-schema";
import { googleAccounts } from "./google-account-schema";
import { emails } from "./email-schema";
import { emailAnalyses } from "./email-analysis-schema";

export const responsibilityOwnerTypeEnum = pgEnum("responsibility_owner_type", [
  "user",
  "other",
  "unclear",
]);

export const responsibilityPriorityEnum = pgEnum("responsibility_priority", [
  "low",
  "medium",
  "high",
  "urgent",
]);

export const responsibilityStatusEnum = pgEnum("responsibility_status", [
  "open",
  "completed",
  "dismissed",
  "deferred",
  "superseded",
]);

export const responsibilityDeadlineTypeEnum = pgEnum(
  "responsibility_deadline_type",
  ["explicit", "inferred", "none"],
);

export const responsibilities = pgTable(
  "responsibilities",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),

    googleAccountId: uuid("google_account_id").notNull(),

    // Nullable so a responsibility can survive source email deletion.
    emailId: uuid("email_id").references(() => emails.id, {
      onDelete: "set null",
    }),

    // Provenance: the analysis that first created this responsibility.
    originAnalysisId: uuid("origin_analysis_id").references(
      () => emailAnalyses.id,
      { onDelete: "set null" },
    ),

    // Most recent analysis that matched this responsibility.
    lastSeenAnalysisId: uuid("last_seen_analysis_id").references(
      () => emailAnalyses.id,
      { onDelete: "set null" },
    ),

    title: text("title").notNull(),
    description: text("description"),

    ownerType: responsibilityOwnerTypeEnum("owner_type")
      .notNull()
      .default("unclear"),

    ownerName: text("owner_name"),

    priority: responsibilityPriorityEnum("priority")
      .notNull()
      .default("medium"),

    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    deadlineText: text("deadline_text"),

    deadlineType: responsibilityDeadlineTypeEnum("deadline_type")
      .notNull()
      .default("none"),

    status: responsibilityStatusEnum("status").notNull().default("open"),

    deferredUntil: timestamp("deferred_until", {
      withTimezone: true,
    }),

    completedAt: timestamp("completed_at", {
      withTimezone: true,
    }),

    dismissedAt: timestamp("dismissed_at", {
      withTimezone: true,
    }),

    // Initial protection against AI overwriting user-edited content.
    isUserEdited: boolean("is_user_edited").notNull().default(false),

    // Source snapshot preserves useful context if the email is detached.
    sourceSubject: text("source_subject"),
    sourceSender: text("source_sender"),
    sourceReceivedAt: timestamp("source_received_at", {
      withTimezone: true,
    }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // Allows a pending action to reference a responsibility
    // while verifying both user and account ownership.
    unique("responsibilities_id_user_account_unique").on(
      table.id,
      table.userId,
      table.googleAccountId,
    ),

    index("responsibilities_user_status_idx").on(table.userId, table.status),

    index("responsibilities_account_status_idx").on(
      table.googleAccountId,
      table.status,
    ),

    index("responsibilities_email_idx").on(table.emailId),

    index("responsibilities_deadline_idx").on(table.userId, table.deadlineAt),

    index("responsibilities_deferred_idx").on(
      table.status,
      table.deferredUntil,
    ),

    foreignKey({
      name: "responsibilities_account_user_fk",
      columns: [table.googleAccountId, table.userId],
      foreignColumns: [googleAccounts.id, googleAccounts.userId],
    }).onDelete("cascade"),

    check(
      "responsibilities_completion_time_check",
      sql`
        (${table.status} = 'completed' AND ${table.completedAt} IS NOT NULL)
        OR
        (${table.status} <> 'completed' AND ${table.completedAt} IS NULL)
      `,
    ),

    check(
      "responsibilities_dismissal_time_check",
      sql`
        (${table.status} = 'dismissed' AND ${table.dismissedAt} IS NOT NULL)
        OR
        (${table.status} <> 'dismissed' AND ${table.dismissedAt} IS NULL)
      `,
    ),

    check(
      "responsibilities_deferred_time_check",
      sql`
        ${table.status} <> 'deferred'
        OR ${table.deferredUntil} IS NOT NULL
      `,
    ),

    check(
      "responsibilities_deadline_type_check",
      sql`
        (${table.deadlineType} = 'none' AND ${table.deadlineAt} IS NULL)
        OR
        (${table.deadlineType} IN ('explicit', 'inferred'))
      `,
    ),
  ],
);

export const responsibilitiesRelations = relations(
  responsibilities,
  ({ one }) => ({
    user: one(user, {
      fields: [responsibilities.userId],
      references: [user.id],
    }),

    googleAccount: one(googleAccounts, {
      fields: [responsibilities.googleAccountId],
      references: [googleAccounts.id],
    }),

    email: one(emails, {
      fields: [responsibilities.emailId],
      references: [emails.id],
    }),

    originAnalysis: one(emailAnalyses, {
      fields: [responsibilities.originAnalysisId],
      references: [emailAnalyses.id],
      relationName: "responsibilityOriginAnalysis",
    }),

    lastSeenAnalysis: one(emailAnalyses, {
      fields: [responsibilities.lastSeenAnalysisId],
      references: [emailAnalyses.id],
      relationName: "responsibilityLastSeenAnalysis",
    }),
  }),
);
