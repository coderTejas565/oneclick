import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  index,
  unique,
  foreignKey,
  boolean,
  jsonb,
  check,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-account-schema";

export const emailThreads = pgTable(
  "email_threads",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    // Gmail's thread ID
    providerThreadId: text("provider_thread_id").notNull(),

    subject: text("subject"),
    snippet: text("snippet"),

    latestMessageAt: timestamp("latest_message_at", {
      withTimezone: true,
    }),

    messageCount: integer("message_count").notNull().default(0),

    providerHistoryId: text("provider_history_id"),

    syncedAt: timestamp("synced_at", {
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
    unique("email_threads_account_provider_unique").on(
      table.googleAccountId,
      table.providerThreadId,
    ),

    unique("email_threads_id_account_unique").on(
      table.id,
      table.googleAccountId,
    ),

    check(
      "email_threads_message_count_nonnegative_check",
      sql`${table.messageCount} >= 0`,
    ),

    index("email_threads_account_latest_idx").on(
      table.googleAccountId,
      table.latestMessageAt,
    ),
  ],
);

export type EmailAddress = {
  name?: string;
  email: string;
};

export const emails = pgTable(
  "emails",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id").notNull(),

    threadId: uuid("thread_id").notNull(),

    providerMessageId: text("provider_message_id").notNull(),

    fromAddress: jsonb("from_address").$type<EmailAddress>().notNull(),

    toAddresses: jsonb("to_addresses")
      .$type<EmailAddress[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    ccAddresses: jsonb("cc_addresses")
      .$type<EmailAddress[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    bccAddresses: jsonb("bcc_addresses")
      .$type<EmailAddress[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    replyToAddresses: jsonb("reply_to_addresses")
      .$type<EmailAddress[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    subject: text("subject"),
    snippet: text("snippet"),
    bodyText: text("body_text"),

    receivedAt: timestamp("received_at", {
      withTimezone: true,
    }).notNull(),

    labels: text("labels")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),

    isUnread: boolean("is_unread").notNull().default(false),

    isStarred: boolean("is_starred").notNull().default(false),

    hasAttachments: boolean("has_attachments").notNull().default(false),

    providerHistoryId: text("provider_history_id"),

    providerUpdatedAt: timestamp("provider_updated_at", {
      withTimezone: true,
    }),

    syncedAt: timestamp("synced_at", {
      withTimezone: true,
    }),

    deletedAt: timestamp("deleted_at", {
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
    unique("emails_account_provider_unique").on(
      table.googleAccountId,
      table.providerMessageId,
    ),

    foreignKey({
      name: "emails_thread_account_fk",
      columns: [table.threadId, table.googleAccountId],
      foreignColumns: [emailThreads.id, emailThreads.googleAccountId],
    }).onDelete("cascade"),

    unique("emails_id_account_unique").on(table.id, table.googleAccountId),

    index("emails_account_received_idx").on(
      table.googleAccountId,
      table.receivedAt,
    ),

    index("emails_account_unread_received_idx").on(
      table.googleAccountId,
      table.isUnread,
      table.receivedAt,
    ),

    index("emails_thread_received_idx").on(table.threadId, table.receivedAt),
  ],
);

export const emailThreadsRelations = relations(
  emailThreads,
  ({ one, many }) => ({
    googleAccount: one(googleAccounts, {
      fields: [emailThreads.googleAccountId],
      references: [googleAccounts.id],
    }),
    emails: many(emails),
  }),
);

export const emailsRelations = relations(emails, ({ one }) => ({
  thread: one(emailThreads, {
    fields: [emails.threadId, emails.googleAccountId],
    references: [emailThreads.id, emailThreads.googleAccountId],
  }),
}));
