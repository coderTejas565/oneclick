import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  boolean,
  real,
  timestamp,
  jsonb,
  index,
  check,
} from "drizzle-orm/pg-core";

import { emails } from "./email-schema";

export const emailClassifications = pgTable(
  "email_classifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    emailId: uuid("email_id")
      .notNull()
      .unique()
      .references(() => emails.id, {
        onDelete: "cascade",
      }),

    category: text("category").notNull(),
    priority: text("priority").notNull(),

    summary: text("summary"),

    actionRequired: boolean("action_required").notNull().default(false),

    suggestedAction: text("suggested_action"),

    confidence: real("confidence"),

    // Model information for debugging and evaluation
    modelProvider: text("model_provider").notNull(),
    modelName: text("model_name").notNull(),
    promptVersion: text("prompt_version").notNull(),

    // Additional structured classification output
    metadata: jsonb("metadata"),

    classifiedAt: timestamp("classified_at", {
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
    index("email_classifications_category_idx").on(table.category),

    check(
      "email_classifications_confidence_range_check",
      sql`
    ${table.confidence} IS NULL
    OR ${table.confidence} BETWEEN 0 AND 1
  `,
    ),

    index("email_classifications_priority_idx").on(table.priority),
  ],
);

export const emailClassificationsRelations = relations(
  emailClassifications,
  ({ one }) => ({
    email: one(emails, {
      fields: [emailClassifications.emailId],
      references: [emails.id],
    }),
  }),
);
