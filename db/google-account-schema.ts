import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  integer,
  index,
  unique,
  check,
} from "drizzle-orm/pg-core";

import { customType } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

import { user } from "./auth-schema";

// Account connection lifecycle
export const googleAccountStatusEnum = pgEnum("google_account_status", [
  "connected",
  "disconnected",
  "reauth_required",
]);

// One row per OneClick user + Google identity
export const googleAccounts = pgTable(
  "google_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),

    // Google's stable OAuth subject (sub), NOT the email address
    googleSubject: text("google_subject").notNull(),

    email: text("email").notNull(),
    displayName: text("display_name"),

    status: googleAccountStatusEnum("status").notNull().default("connected"),

    grantedScopes: text("granted_scopes")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),

    // First successful connection
    connectedAt: timestamp("connected_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    // Most recent successful connection/reconnection
    lastConnectedAt: timestamp("last_connected_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    disconnectedAt: timestamp("disconnected_at", {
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
    // Same Google identity cannot be connected twice by one user
    unique("google_accounts_user_subject_unique").on(
      table.userId,
      table.googleSubject,
    ),

    // Required for future composite ownership foreign keys
    unique("google_accounts_id_user_unique").on(table.id, table.userId),

    index("google_accounts_user_status_idx").on(table.userId, table.status),

    index("google_accounts_google_subject_idx").on(table.googleSubject),

    check(
      "google_accounts_disconnected_at_check",
      sql`
        (
          ${table.status} = 'disconnected'
          AND ${table.disconnectedAt} IS NOT NULL
        )
        OR
        (
          ${table.status} <> 'disconnected'
          AND ${table.disconnectedAt} IS NULL
        )
      `,
    ),
  ],
);

// One encrypted credential bundle per Google account
export const googleCredentials = pgTable(
  "google_credentials",
  {
    googleAccountId: uuid("google_account_id")
      .primaryKey()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    // AES-256-GCM encrypted JSON payload containing accessToken
    // and refreshToken.
    ciphertext: bytea("ciphertext").notNull(),

    // AES-GCM nonce: exactly 12 bytes
    nonce: bytea("nonce").notNull(),

    // AES-GCM authentication tag: exactly 16 bytes
    authTag: bytea("auth_tag").notNull(),

    // Identifies which externally managed encryption key was used
    encryptionKeyVersion: integer("encryption_key_version").notNull(),

    // Metadata used to determine when the access token expires
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),

    credentialVersion: integer("credential_version").notNull().default(1),

    refreshLeaseToken: uuid("refresh_lease_token"),

    refreshLeaseExpiresAt: timestamp("refresh_lease_expires_at", {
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
    check(
      "google_credentials_nonce_length_check",
      sql`octet_length(${table.nonce}) = 12`,
    ),

    check(
      "google_credentials_auth_tag_length_check",
      sql`octet_length(${table.authTag}) = 16`,
    ),

    check(
      "google_credentials_key_version_check",
      sql`${table.encryptionKeyVersion} > 0`,
    ),
    check(
      "google_credentials_version_positive_check",
      sql`${table.credentialVersion} > 0`,
    ),

    check(
      "google_credentials_refresh_lease_consistency_check",
      sql`
    (
      ${table.refreshLeaseToken} IS NULL
      AND ${table.refreshLeaseExpiresAt} IS NULL
    )
    OR
    (
      ${table.refreshLeaseToken} IS NOT NULL
      AND ${table.refreshLeaseExpiresAt} IS NOT NULL
    )
  `,
    ),
  ],
);

export const googleAccountsRelations = relations(googleAccounts, ({ one }) => ({
  user: one(user, {
    fields: [googleAccounts.userId],
    references: [user.id],
  }),

  credentials: one(googleCredentials),
}));

export const googleCredentialsRelations = relations(
  googleCredentials,
  ({ one }) => ({
    googleAccount: one(googleAccounts, {
      fields: [googleCredentials.googleAccountId],
      references: [googleAccounts.id],
    }),
  }),
);
