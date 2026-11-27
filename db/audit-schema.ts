import { relations } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  jsonb,
  timestamp,
  index,
} from "drizzle-orm/pg-core";

import { user } from "./auth-schema";
import { googleAccounts } from "./google-account-schema";

export const auditActorTypeEnum = pgEnum("audit_actor_type", [
  "user",
  "system",
]);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    userId: text("user_id").references(() => user.id, {
      onDelete: "set null",
    }),

    googleAccountId: uuid("google_account_id").references(
      () => googleAccounts.id,
      {
        onDelete: "set null",
      },
    ),

    actorType: auditActorTypeEnum("actor_type").notNull(),

    actionType: text("action_type").notNull(),

    resourceType: text("resource_type"),
    resourceId: text("resource_id"),

    // Additional non-sensitive event context
    metadata: jsonb("metadata"),

    requestId: text("request_id"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_logs_user_created_idx").on(table.userId, table.createdAt),

    index("audit_logs_account_created_idx").on(
      table.googleAccountId,
      table.createdAt,
    ),

    index("audit_logs_action_type_idx").on(table.actionType),

    index("audit_logs_request_id_idx").on(table.requestId),
  ],
);

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(user, {
    fields: [auditLogs.userId],
    references: [user.id],
  }),

  googleAccount: one(googleAccounts, {
    fields: [auditLogs.googleAccountId],
    references: [googleAccounts.id],
  }),
}));
