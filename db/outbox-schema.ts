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
  check,
} from "drizzle-orm/pg-core";

export const outboxStatusEnum = pgEnum("outbox_status", [
  "pending",
  "delivered",
]);

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    eventName: text("event_name").notNull(),

    // Keep payload minimal: IDs, not email bodies or credentials.
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),

    // Prevent duplicate events for the same logical operation.
    dedupeKey: text("dedupe_key").notNull().unique(),

    status: outboxStatusEnum("status").notNull().default("pending"),

    // Number of delivery attempts, including attempts interrupted by crashes.
    attempts: integer("attempts").notNull().default(0),

    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    // Identifies the dispatcher currently claiming this event.
    claimToken: uuid("claim_token"),

    // The claim expires if the dispatcher crashes or stops processing.
    claimedUntil: timestamp("claimed_until", { withTimezone: true }),

    deliveredAt: timestamp("delivered_at", { withTimezone: true }),

    // Safe error codes only, never raw provider responses.
    lastErrorCode: text("last_error_code"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("outbox_pending_available_idx")
      .on(table.availableAt, table.claimedUntil, table.createdAt)
      .where(sql`${table.status} = 'pending'`),

    check("outbox_attempts_nonnegative_check", sql`${table.attempts} >= 0`),

    check(
      "outbox_delivery_timestamp_check",
      sql`
        (${table.status} = 'delivered' AND ${table.deliveredAt} IS NOT NULL)
        OR
        (${table.status} = 'pending' AND ${table.deliveredAt} IS NULL)
      `,
    ),

    check(
      "outbox_claim_consistency_check",
      sql`
        (
          ${table.claimToken} IS NULL
          AND ${table.claimedUntil} IS NULL
        )
        OR
        (
          ${table.claimToken} IS NOT NULL
          AND ${table.claimedUntil} IS NOT NULL
          AND ${table.status} = 'pending'
        )
      `,
    ),
  ],
);

export const outboxEventsRelations = relations(outboxEvents, () => ({}));
