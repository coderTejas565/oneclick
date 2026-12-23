import { relations, sql } from "drizzle-orm";
import {
  pgEnum,
  pgTable,
  uuid,
  integer,
  text,
  jsonb,
  timestamp,
  unique,
  index,
  check,
  foreignKey,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-account-schema";
import { emails } from "./email-schema";
import { emailAnalyses } from "./email-analysis-schema";
import { responsibilities } from "./responsibility-schema";
import { pendingActions } from "./action-schema";

export const suggestedActionTypeEnum = pgEnum("suggested_action_type", [
  "draft_reply",
  "schedule_meeting",
  "review",
]);

export const suggestedActionStatusEnum = pgEnum("suggested_action_status", [
  "pending",
  "prepared",
  "dismissed",
  "superseded",
]);

export type SuggestedActionProposal = {
  version: 1;
} & (
  | {
      type: "draft_reply";
      body: string;
    }
  | {
      type: "schedule_meeting";
      summary: string;
      description: string | null;
      proposedTimeText: string | null;
      location: string | null;
    }
  | {
      type: "review";
    }
);

export const suggestedActions = pgTable(
  "suggested_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    userId: text("user_id").notNull(),

    googleAccountId: uuid("google_account_id").notNull(),

    emailId: uuid("email_id").notNull(),

    analysisId: uuid("analysis_id").notNull(),

    // Original position in the validated AI analysis result.
    // Used for idempotency and traceability, not as a responsibility ID.
    suggestionIndex: integer("suggestion_index").notNull(),

    responsibilityId: uuid("responsibility_id"),

    type: suggestedActionTypeEnum("type").notNull(),

    title: text("title").notNull(),

    reason: text("reason").notNull(),

    // Versioned, type-specific proposal.
    // Recipients and executable event timestamps are resolved separately.
    proposal: jsonb("proposal").$type<SuggestedActionProposal>().notNull(),

    status: suggestedActionStatusEnum("status").notNull().default("pending"),

    // Set when a suggestion is converted into a pending action.
    // Preparation does not mean user approval or execution.
    pendingActionId: uuid("pending_action_id"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // A suggestion position can occur only once per analysis run.
    unique("suggested_actions_analysis_index_unique").on(
      table.analysisId,
      table.suggestionIndex,
    ),

    // One pending action can originate from at most one suggestion.
    unique("suggested_actions_pending_action_unique").on(table.pendingActionId),

    // The source analysis must belong to this exact email.
    foreignKey({
      name: "suggested_actions_analysis_email_fk",
      columns: [table.analysisId, table.emailId],
      foreignColumns: [emailAnalyses.id, emailAnalyses.emailId],
    }).onDelete("cascade"),

    // The email must belong to the specified Google account.
    foreignKey({
      name: "suggested_actions_email_account_fk",
      columns: [table.emailId, table.googleAccountId],
      foreignColumns: [emails.id, emails.googleAccountId],
    }).onDelete("cascade"),

    // The Google account must belong to this user.
    foreignKey({
      name: "suggested_actions_account_user_fk",
      columns: [table.googleAccountId, table.userId],
      foreignColumns: [googleAccounts.id, googleAccounts.userId],
    }).onDelete("cascade"),

    // Any linked responsibility must belong to the same user/account.
    foreignKey({
      name: "suggested_actions_responsibility_owner_fk",
      columns: [table.responsibilityId, table.userId, table.googleAccountId],
      foreignColumns: [
        responsibilities.id,
        responsibilities.userId,
        responsibilities.googleAccountId,
      ],
    }),

    // Any prepared action must belong to the same user/account.
    foreignKey({
      name: "suggested_actions_pending_action_owner_fk",
      columns: [table.pendingActionId, table.userId, table.googleAccountId],
      foreignColumns: [
        pendingActions.id,
        pendingActions.userId,
        pendingActions.googleAccountId,
      ],
    }).onDelete("restrict"),

    check(
      "suggested_actions_index_nonnegative_check",
      sql`${table.suggestionIndex} >= 0`,
    ),

    check(
      "suggested_actions_title_nonempty_check",
      sql`length(trim(${table.title})) > 0`,
    ),

    check(
      "suggested_actions_reason_nonempty_check",
      sql`length(trim(${table.reason})) > 0`,
    ),

    // Proposal type must match the suggestion type.
    check(
      "suggested_actions_proposal_type_check",
      sql`${table.proposal}->>'type' = ${table.type}::text
        AND ${table.proposal}->>'version' = '1'`,
    ),

    // Review suggestions cannot become executable pending actions.
    check(
      "suggested_actions_review_not_prepared_check",
      sql`${table.type} <> 'review' OR ${table.status} <> 'prepared'`,
    ),

    // Prepared suggestions must have a corresponding pending action.
    check(
      "suggested_actions_prepared_link_check",
      sql`(
        ${table.status} = 'prepared'
        AND ${table.pendingActionId} IS NOT NULL
      ) OR (
        ${table.status} <> 'prepared'
        AND ${table.pendingActionId} IS NULL
      )`,
    ),

    index("suggested_actions_user_status_created_idx").on(
      table.userId,
      table.status,
      table.createdAt,
    ),

    index("suggested_actions_email_created_idx").on(
      table.emailId,
      table.createdAt,
    ),

    index("suggested_actions_analysis_status_idx").on(
      table.analysisId,
      table.status,
    ),

    index("suggested_actions_responsibility_idx").on(table.responsibilityId),
  ],
);

export const suggestedActionsRelations = relations(
  suggestedActions,
  ({ one }) => ({
    googleAccount: one(googleAccounts, {
      fields: [suggestedActions.googleAccountId],
      references: [googleAccounts.id],
    }),

    email: one(emails, {
      fields: [suggestedActions.emailId, suggestedActions.googleAccountId],
      references: [emails.id, emails.googleAccountId],
    }),

    analysis: one(emailAnalyses, {
      fields: [suggestedActions.analysisId, suggestedActions.emailId],
      references: [emailAnalyses.id, emailAnalyses.emailId],
    }),

    responsibility: one(responsibilities, {
      fields: [
        suggestedActions.responsibilityId,
        suggestedActions.userId,
        suggestedActions.googleAccountId,
      ],
      references: [
        responsibilities.id,
        responsibilities.userId,
        responsibilities.googleAccountId,
      ],
    }),

    pendingAction: one(pendingActions, {
      fields: [
        suggestedActions.pendingActionId,
        suggestedActions.userId,
        suggestedActions.googleAccountId,
      ],
      references: [
        pendingActions.id,
        pendingActions.userId,
        pendingActions.googleAccountId,
      ],
    }),
  }),
);
