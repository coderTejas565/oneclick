import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  timestamp,
  jsonb,
  index,
  unique,
  check,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-account-schema";

// Resources that OneClick synchronizes
export const syncResourceTypeEnum = pgEnum("sync_resource_type", [
  "gmail",
  "calendar",
]);

export const syncStatusEnum = pgEnum("sync_status", [
  "idle",
  "running",
  "failed",
  "disabled",
]);

export const syncRunStatusEnum = pgEnum("sync_run_status", [
  "running",
  "succeeded",
  "partial",
  "failed",
]);

export const syncStates = pgTable(
  "sync_states",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    resourceType: syncResourceTypeEnum("resource_type").notNull(),

    // Gmail: "mailbox"
    // Calendar: Google provider calendar ID
    resourceKey: text("resource_key").notNull(),

    // Gmail: historyId
    // Calendar: nextSyncToken
    syncCursor: text("sync_cursor"),

    status: syncStatusEnum("status").notNull().default("idle"),

    initialSyncCompletedAt: timestamp("initial_sync_completed_at", {
      withTimezone: true,
    }),

    lastSuccessAt: timestamp("last_success_at", {
      withTimezone: true,
    }),

    nextSyncAt: timestamp("next_sync_at", {
      withTimezone: true,
    }),

    // Distributed worker coordination
    leaseToken: uuid("lease_token"),

    leaseExpiresAt: timestamp("lease_expires_at", {
      withTimezone: true,
    }),

    lastErrorCode: text("last_error_code"),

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
    unique("sync_states_account_resource_unique").on(
      table.googleAccountId,
      table.resourceType,
      table.resourceKey,
    ),

    index("sync_states_status_next_sync_idx").on(
      table.status,
      table.nextSyncAt,
    ),

    index("sync_states_account_idx").on(table.googleAccountId),

    check(
      "sync_states_running_lease_check",
      sql`
    (
      ${table.status} = 'running'
      AND ${table.leaseToken} IS NOT NULL
      AND ${table.leaseExpiresAt} IS NOT NULL
    )
    OR
    (
      ${table.status} <> 'running'
      AND ${table.leaseToken} IS NULL
      AND ${table.leaseExpiresAt} IS NULL
    )
  `,
    ),
  ],
);

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    resourceType: syncResourceTypeEnum("resource_type").notNull(),

    resourceKey: text("resource_key").notNull(),

    status: syncRunStatusEnum("status").notNull().default("running"),

    startedAt: timestamp("started_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    finishedAt: timestamp("finished_at", {
      withTimezone: true,
    }),

    itemsDiscovered: integer("items_discovered").notNull().default(0),

    itemsProcessed: integer("items_processed").notNull().default(0),

    itemsFailed: integer("items_failed").notNull().default(0),

    errorCode: text("error_code"),

    metadata: jsonb("metadata"),
  },
  (table) => [
    index("sync_runs_account_started_idx").on(
      table.googleAccountId,
      table.startedAt,
    ),

    index("sync_runs_status_idx").on(table.status),

    check(
      "sync_runs_counters_nonnegative_check",
      sql`
    ${table.itemsDiscovered} >= 0
    AND ${table.itemsProcessed} >= 0
    AND ${table.itemsFailed} >= 0
  `,
    ),

    check(
      "sync_runs_finished_at_check",
      sql`
    ${table.finishedAt} IS NULL
    OR ${table.finishedAt} >= ${table.startedAt}
  `,
    ),
  ],
);

export const syncStatesRelations = relations(syncStates, ({ one }) => ({
  googleAccount: one(googleAccounts, {
    fields: [syncStates.googleAccountId],
    references: [googleAccounts.id],
  }),
}));

export const syncRunsRelations = relations(syncRuns, ({ one }) => ({
  googleAccount: one(googleAccounts, {
    fields: [syncRuns.googleAccountId],
    references: [googleAccounts.id],
  }),
}));
