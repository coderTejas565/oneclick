import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  index,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-account-schema";

export const googleCalendars = pgTable(
  "google_calendars",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    // Google Calendar API calendar ID
    providerCalendarId: text("provider_calendar_id").notNull(),

    summary: text("summary").notNull(),
    description: text("description"),
    timeZone: text("time_zone"),

    isPrimary: boolean("is_primary").notNull().default(false),

    // Google access role: owner, writer, reader, freeBusyReader
    accessRole: text("access_role").notNull(),

    // Whether OneClick should sync events from this calendar
    selectedForSync: boolean("selected_for_sync").notNull().default(true),

    // Soft metadata refresh timestamp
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
    unique("google_calendars_account_provider_unique").on(
      table.googleAccountId,
      table.providerCalendarId,
    ),

    // Needed for composite FK from calendar_events
    unique("google_calendars_id_account_unique").on(
      table.id,
      table.googleAccountId,
    ),

    uniqueIndex("google_calendars_one_primary_per_account_idx")
      .on(table.googleAccountId)
      .where(sql`${table.isPrimary} = true`),

    index("google_calendars_account_idx").on(table.googleAccountId),

    index("google_calendars_sync_selection_idx").on(
      table.googleAccountId,
      table.selectedForSync,
    ),
  ],
);

export const googleCalendarsRelations = relations(
  googleCalendars,
  ({ one }) => ({
    googleAccount: one(googleAccounts, {
      fields: [googleCalendars.googleAccountId],
      references: [googleAccounts.id],
    }),
  }),
);
