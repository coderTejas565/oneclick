import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  timestamp,
  date,
  jsonb,
  index,
  unique,
  foreignKey,
  check,
  pgEnum,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-account-schema";
import { googleCalendars } from "./google-calendar-schema";

export type CalendarPerson = {
  email: string;
  displayName?: string;
  responseStatus?: string;
};

export const calendarEventStatusEnum = pgEnum("calendar_event_status", [
  "confirmed",
  "tentative",
]);

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    googleAccountId: uuid("google_account_id").notNull(),

    calendarId: uuid("calendar_id").notNull(),

    // Google Calendar event ID
    providerEventId: text("provider_event_id").notNull(),

    summary: text("summary"),
    description: text("description"),
    location: text("location"),

    // Timed events
    startAt: timestamp("start_at", {
      withTimezone: true,
    }),

    endAt: timestamp("end_at", {
      withTimezone: true,
    }),

    startTimeZone: text("start_time_zone"),
    endTimeZone: text("end_time_zone"),

    // All-day events (endDate is exclusive)
    startDate: date("start_date"),
    endDate: date("end_date"),

    status: calendarEventStatusEnum("status").notNull().default("confirmed"),

    organizer: jsonb("organizer").$type<CalendarPerson>(),

    attendees: jsonb("attendees")
      .$type<CalendarPerson[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    // Recurring event information
    recurringEventId: text("recurring_event_id"),

    // Google may provide either date or dateTime here
    originalStartTime: jsonb("original_start_time"),

    // Provider synchronization metadata
    etag: text("etag"),

    providerUpdatedAt: timestamp("provider_updated_at", {
      withTimezone: true,
    }),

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
    // A provider event must be unique within its calendar/account.
    unique("calendar_events_provider_unique").on(
      table.googleAccountId,
      table.calendarId,
      table.providerEventId,
    ),

    // Prevent events from referencing another account's calendar.
    foreignKey({
      name: "calendar_events_calendar_account_fk",
      columns: [table.calendarId, table.googleAccountId],
      foreignColumns: [googleCalendars.id, googleCalendars.googleAccountId],
    }).onDelete("cascade"),

    // A timed event OR an all-day event, never a mixture.
    check(
      "calendar_events_valid_time_range_check",
      sql`
        (
          ${table.startAt} IS NOT NULL
          AND ${table.endAt} IS NOT NULL
          AND ${table.startDate} IS NULL
          AND ${table.endDate} IS NULL
          AND ${table.startAt} < ${table.endAt}
        )
        OR
        (
          ${table.startAt} IS NULL
          AND ${table.endAt} IS NULL
          AND ${table.startDate} IS NOT NULL
          AND ${table.endDate} IS NOT NULL
          AND ${table.startDate} < ${table.endDate}
        )
      `,
    ),

    index("calendar_events_calendar_start_at_idx").on(
      table.calendarId,
      table.startAt,
    ),

    index("calendar_events_calendar_start_date_idx").on(
      table.calendarId,
      table.startDate,
    ),

    index("calendar_events_account_idx").on(table.googleAccountId),
  ],
);

export const calendarEventsRelations = relations(calendarEvents, ({ one }) => ({
  googleAccount: one(googleAccounts, {
    fields: [calendarEvents.googleAccountId],
    references: [googleAccounts.id],
  }),

  calendar: one(googleCalendars, {
    fields: [calendarEvents.calendarId, calendarEvents.googleAccountId],
    references: [googleCalendars.id, googleCalendars.googleAccountId],
  }),
}));
