import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  jsonb,
  integer,
  timestamp,
  index,
  unique,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";

import { responsibilities } from "./responsibility-schema";

import { user } from "./auth-schema";
import { googleAccounts } from "./google-account-schema";

export const actionTypeEnum = pgEnum("action_type", [
  "send_email_reply",
  "create_calendar_event",
]);

export const actionSourceEnum = pgEnum("action_source", ["user", "ai"]);

export const pendingActionStatusEnum = pgEnum("pending_action_status", [
  "pending_approval",
  "approved",
  "rejected",
  "executing",
  "succeeded",
  "failed",
  "unknown",
  "expired",
  "cancelled",
]);

export const executionStatusEnum = pgEnum("execution_status", [
  "started",
  "succeeded",
  "failed",
  "unknown",
]);

export const pendingActions = pgTable(
  "pending_actions",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    userId: text("user_id")
      .notNull()
      .references(() => user.id, {
        onDelete: "cascade",
      }),

    googleAccountId: uuid("google_account_id").notNull(),

    // Optional link to the responsibility this action addresses.
    responsibilityId: uuid("responsibility_id"),

    actionType: actionTypeEnum("action_type").notNull(),

    source: actionSourceEnum("source").notNull(),

    // Versioned, validated action payload
    payload: jsonb("payload").notNull(),

    // Original proposal, preserved even if the user edits payload.
    originalPayload: jsonb("original_payload").notNull(),

    payloadVersion: integer("payload_version").notNull().default(1),

    status: pendingActionStatusEnum("status")
      .notNull()
      .default("pending_approval"),

    // Prevent duplicate creation from retried requests
    idempotencyKey: text("idempotency_key").notNull(),

    expiresAt: timestamp("expires_at", {
      withTimezone: true,
    }),

    approvedAt: timestamp("approved_at", {
      withTimezone: true,
    }),

    rejectedAt: timestamp("rejected_at", {
      withTimezone: true,
    }),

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
    unique("pending_actions_user_idempotency_unique").on(
      table.userId,
      table.idempotencyKey,
    ),

    foreignKey({
      name: "pending_actions_account_user_fk",
      columns: [table.googleAccountId, table.userId],
      foreignColumns: [googleAccounts.id, googleAccounts.userId],
    }).onDelete("cascade"),

    foreignKey({
      name: "pending_actions_responsibility_owner_fk",
      columns: [table.responsibilityId, table.userId, table.googleAccountId],
      foreignColumns: [
        responsibilities.id,
        responsibilities.userId,
        responsibilities.googleAccountId,
      ],
    }),

    index("pending_actions_user_status_created_idx").on(
      table.userId,
      table.status,
      table.createdAt,
    ),

    index("pending_actions_account_idx").on(table.googleAccountId),

    unique("pending_actions_id_owner_account_unique").on(
      table.id,
      table.userId,
      table.googleAccountId,
    ),

    check(
      "pending_actions_payload_version_check",
      sql`${table.payloadVersion} > 0`,
    ),

    check(
      "pending_actions_approval_decision_check",
      sql`
    NOT (
      ${table.approvedAt} IS NOT NULL
      AND ${table.rejectedAt} IS NOT NULL
    )
  `,
    ),

    check(
      "pending_actions_status_decision_check",
      sql`
    (
      ${table.status} IN (
        'approved',
        'executing',
        'succeeded',
        'failed',
        'unknown'
      )
      AND ${table.approvedAt} IS NOT NULL
      AND ${table.rejectedAt} IS NULL
    )
    OR
    (
      ${table.status} = 'rejected'
      AND ${table.rejectedAt} IS NOT NULL
      AND ${table.approvedAt} IS NULL
    )
    OR
    (
    ${table.status} = 'pending_approval'
    AND ${table.approvedAt} IS NULL
    AND ${table.rejectedAt} IS NULL
    )
    OR
    (
    ${table.status} IN ('expired', 'cancelled')
    AND ${table.rejectedAt} IS NULL
    )
    `,
    ),
  ],
);

export const actionExecutions = pgTable(
  "action_executions",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    pendingActionId: uuid("pending_action_id")
      .notNull()
      .references(() => pendingActions.id, {
        onDelete: "cascade",
      }),

    attemptNumber: integer("attempt_number").notNull(),

    status: executionStatusEnum("status").notNull().default("started"),

    providerResourceId: text("provider_resource_id"),

    errorCode: text("error_code"),

    startedAt: timestamp("started_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    finishedAt: timestamp("finished_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    unique("action_executions_attempt_unique").on(
      table.pendingActionId,
      table.attemptNumber,
    ),

    index("action_executions_action_idx").on(table.pendingActionId),

    check(
      "action_executions_attempt_number_check",
      sql`${table.attemptNumber} > 0`,
    ),

    check(
      "action_executions_finished_at_check",
      sql`
    ${table.finishedAt} IS NULL
    OR ${table.finishedAt} >= ${table.startedAt}
  `,
    ),
  ],
);

export const pendingActionsRelations = relations(
  pendingActions,
  ({ one, many }) => ({
    user: one(user, {
      fields: [pendingActions.userId],
      references: [user.id],
    }),

    responsibility: one(responsibilities, {
      fields: [
        pendingActions.responsibilityId,
        pendingActions.userId,
        pendingActions.googleAccountId,
      ],
      references: [
        responsibilities.id,
        responsibilities.userId,
        responsibilities.googleAccountId,
      ],
    }),

    googleAccount: one(googleAccounts, {
      fields: [pendingActions.googleAccountId],
      references: [googleAccounts.id],
    }),

    executions: many(actionExecutions),
  }),
);

export const actionExecutionsRelations = relations(
  actionExecutions,
  ({ one }) => ({
    pendingAction: one(pendingActions, {
      fields: [actionExecutions.pendingActionId],
      references: [pendingActions.id],
    }),
  }),
);
