import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  unique,
  index,
  check,
} from "drizzle-orm/pg-core";

import { emails } from "./email-schema";

export const emailAttachments = pgTable(
  "email_attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    emailId: uuid("email_id")
      .notNull()
      .references(() => emails.id, {
        onDelete: "cascade",
      }),

    // Gmail's attachment identifier
    providerAttachmentId: text("provider_attachment_id").notNull(),

    filename: text("filename").notNull(),

    mimeType: text("mime_type"),

    sizeBytes: integer("size_bytes"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("email_attachments_email_provider_unique").on(
      table.emailId,
      table.providerAttachmentId,
    ),

    check(
      "email_attachments_size_nonnegative_check",
      sql`${table.sizeBytes} IS NULL OR ${table.sizeBytes} >= 0`,
    ),

    index("email_attachments_email_idx").on(table.emailId),
  ],
);

export const emailAttachmentsRelations = relations(
  emailAttachments,
  ({ one }) => ({
    email: one(emails, {
      fields: [emailAttachments.emailId],
      references: [emails.id],
    }),
  }),
);
