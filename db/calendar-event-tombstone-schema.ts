import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  unique,
  index,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-account-schema";
import { googleCalendars } from "./google-calendar-schema";

export type GoogleOriginalStartTime = {
  date?: string;
  dateTime?: string;
  timeZone?: string;
};

export const calendarEventTombstones = pgTable(
  "calendar_event_tombstones",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id").notNull(),

    calendarId: uuid("calendar_id").notNull(),

    // Google's event ID for the cancelled occurrence
    providerEventId: text("provider_event_id").notNull(),

    // Google's recurring master event ID
    recurringEventId: text("recurring_event_id").notNull(),

    // Identifies which occurrence was cancelled
    originalStartTime: jsonb("original_start_time")
      .$type<GoogleOriginalStartTime>()
      .notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("calendar_event_tombstones_calendar_provider_unique").on(
      table.calendarId,
      table.providerEventId,
    ),

    foreignKey({
      name: "calendar_event_tombstones_calendar_account_fk",
      columns: [table.calendarId, table.googleAccountId],
      foreignColumns: [googleCalendars.id, googleCalendars.googleAccountId],
    }).onDelete("cascade"),

    check(
      "calendar_event_tombstones_original_start_time_check",
      sql`
        (
          ${table.originalStartTime}->>'date' IS NOT NULL
          AND ${table.originalStartTime}->>'dateTime' IS NULL
        )
        OR
        (
          ${table.originalStartTime}->>'date' IS NULL
          AND ${table.originalStartTime}->>'dateTime' IS NOT NULL
        )
      `,
    ),

    index("calendar_event_tombstones_account_idx").on(table.googleAccountId),

    index("calendar_event_tombstones_recurring_event_idx").on(
      table.calendarId,
      table.recurringEventId,
    ),
  ],
);

export const calendarEventTombstonesRelations = relations(
  calendarEventTombstones,
  ({ one }) => ({
    googleAccount: one(googleAccounts, {
      fields: [calendarEventTombstones.googleAccountId],
      references: [googleAccounts.id],
    }),

    calendar: one(googleCalendars, {
      fields: [
        calendarEventTombstones.calendarId,
        calendarEventTombstones.googleAccountId,
      ],
      references: [googleCalendars.id, googleCalendars.googleAccountId],
    }),
  }),
);
