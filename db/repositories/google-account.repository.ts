import { randomUUID } from "node:crypto";

import { and, desc, eq, or, sql } from "drizzle-orm";

import { db } from "@/db/db";

import { googleAccounts, googleCredentials } from "@/db/google-account-schema";

import {
  decryptGoogleTokens,
  encryptGoogleTokens,
} from "@/lib/google/token-encryption";

type PersistGoogleConnectionInput = {
  userId: string;
  googleSubject: string;
  email: string;
  displayName: string | null;
  grantedScopes: string[];
  accessToken: string;
  refreshToken: string | null;
  accessTokenExpiresAt: Date | null;
};

const DEFAULT_REFRESH_LEASE_MS = 30_000;
const MAX_REFRESH_LEASE_MS = 120_000;

type RefreshLeaseInput = {
  googleAccountId: string;
  leaseDurationMs?: number;
};

type CredentialLease = {
  googleAccountId: string;
  credentialVersion: number;
  refreshLeaseToken: string;
  refreshLeaseExpiresAt: Date;
  ciphertext: Buffer;
  nonce: Buffer;
  authTag: Buffer;
  encryptionKeyVersion: number;
  accessTokenExpiresAt: Date | null;
};

export async function acquireCredentialRefreshLease({
  googleAccountId,
  leaseDurationMs = DEFAULT_REFRESH_LEASE_MS,
}: RefreshLeaseInput): Promise<CredentialLease | null> {
  if (
    !Number.isSafeInteger(leaseDurationMs) ||
    leaseDurationMs < 1 ||
    leaseDurationMs > MAX_REFRESH_LEASE_MS
  ) {
    throw new Error("Invalid Google credential refresh lease duration");
  }

  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: googleAccounts.id })
      .from(googleAccounts)
      .where(
        and(
          eq(googleAccounts.id, googleAccountId),
          eq(googleAccounts.status, "connected"),
        ),
      )
      .for("update");

    if (!account) return null;

    const refreshLeaseToken = randomUUID();

    const [credentials] = await tx
      .update(googleCredentials)
      .set({
        refreshLeaseToken,
        refreshLeaseExpiresAt: sql`
          clock_timestamp() + (${leaseDurationMs} * interval '1 millisecond')
        `,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(googleCredentials.googleAccountId, googleAccountId),
          or(
            sql`${googleCredentials.refreshLeaseToken} IS NULL`,
            sql`${googleCredentials.refreshLeaseExpiresAt} <= clock_timestamp()`,
          ),
          or(
            sql`${googleCredentials.accessTokenExpiresAt} IS NULL`,
            sql`${googleCredentials.accessTokenExpiresAt} <= clock_timestamp() + interval '1 minute'`,
          ),
        ),
      )
      .returning({
        googleAccountId: googleCredentials.googleAccountId,
        credentialVersion: googleCredentials.credentialVersion,
        refreshLeaseToken: googleCredentials.refreshLeaseToken,
        refreshLeaseExpiresAt: googleCredentials.refreshLeaseExpiresAt,
        ciphertext: googleCredentials.ciphertext,
        nonce: googleCredentials.nonce,
        authTag: googleCredentials.authTag,
        encryptionKeyVersion: googleCredentials.encryptionKeyVersion,
        accessTokenExpiresAt: googleCredentials.accessTokenExpiresAt,
      });

    if (
      !credentials ||
      !credentials.refreshLeaseToken ||
      !credentials.refreshLeaseExpiresAt
    ) {
      return null;
    }

    return {
      ...credentials,
      refreshLeaseToken: credentials.refreshLeaseToken,
      refreshLeaseExpiresAt: credentials.refreshLeaseExpiresAt,
    };
  });
}

type PersistRefreshedCredentialsInput = {
  googleAccountId: string;
  credentialVersion: number;
  refreshLeaseToken: string;
  encrypted: ReturnType<typeof encryptGoogleTokens>;
  accessTokenExpiresAt: Date | null;
};

export async function persistRefreshedCredentials({
  googleAccountId,
  credentialVersion,
  refreshLeaseToken,
  encrypted,
  accessTokenExpiresAt,
}: PersistRefreshedCredentialsInput): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: googleAccounts.id })
      .from(googleAccounts)
      .where(
        and(
          eq(googleAccounts.id, googleAccountId),
          eq(googleAccounts.status, "connected"),
        ),
      )
      .for("update");

    if (!account) return null;

    const [credentials] = await tx
      .update(googleCredentials)
      .set({
        ...encrypted,
        accessTokenExpiresAt,
        credentialVersion: sql`${googleCredentials.credentialVersion} + 1`,
        refreshLeaseToken: null,
        refreshLeaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(googleCredentials.googleAccountId, googleAccountId),
          eq(googleCredentials.credentialVersion, credentialVersion),
          eq(googleCredentials.refreshLeaseToken, refreshLeaseToken),
          sql`${googleCredentials.refreshLeaseExpiresAt} > clock_timestamp()`,
        ),
      )
      .returning({
        credentialVersion: googleCredentials.credentialVersion,
      });

    return credentials?.credentialVersion ?? null;
  });
}

export async function releaseCredentialRefreshLease(input: {
  googleAccountId: string;
  credentialVersion: number;
  refreshLeaseToken: string;
}): Promise<boolean> {
  const [credentials] = await db
    .update(googleCredentials)
    .set({
      refreshLeaseToken: null,
      refreshLeaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(googleCredentials.googleAccountId, input.googleAccountId),
        eq(googleCredentials.credentialVersion, input.credentialVersion),
        eq(googleCredentials.refreshLeaseToken, input.refreshLeaseToken),
      ),
    )
    .returning({
      googleAccountId: googleCredentials.googleAccountId,
    });

  return Boolean(credentials);
}

export async function markGoogleAccountReauthRequired(input: {
  googleAccountId: string;
  credentialVersion: number;
  refreshLeaseToken: string;
}): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({
        id: googleAccounts.id,
        status: googleAccounts.status,
      })
      .from(googleAccounts)
      .where(eq(googleAccounts.id, input.googleAccountId))
      .for("update");

    if (!account || account.status !== "connected") {
      return false;
    }

    const [credentials] = await tx
      .update(googleCredentials)
      .set({
        credentialVersion: sql`${googleCredentials.credentialVersion} + 1`,
        refreshLeaseToken: null,
        refreshLeaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(googleCredentials.googleAccountId, input.googleAccountId),
          eq(googleCredentials.credentialVersion, input.credentialVersion),
          eq(googleCredentials.refreshLeaseToken, input.refreshLeaseToken),
          sql`${googleCredentials.refreshLeaseExpiresAt} > clock_timestamp()`,
        ),
      )
      .returning({
        googleAccountId: googleCredentials.googleAccountId,
      });

    if (!credentials) return false;

    await tx
      .update(googleAccounts)
      .set({
        status: "reauth_required",
        disconnectedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(googleAccounts.id, input.googleAccountId));

    return true;
  });
}

/**
 * Persists a Google OAuth connection.
 *
 * Account row is locked before credentials are read or modified.
 * This serializes reconnects against refresh, disconnect and reauth.
 */
export async function persistGoogleConnection(
  input: PersistGoogleConnectionInput,
) {
  return db.transaction(async (tx) => {
    const now = new Date();

    // Create the identity if it doesn't exist.
    // Existing identities are not modified by this statement.
    await tx
      .insert(googleAccounts)
      .values({
        userId: input.userId,
        googleSubject: input.googleSubject,
        email: input.email,
        displayName: input.displayName,
        status: "connected",
        grantedScopes: input.grantedScopes,
        connectedAt: now,
        lastConnectedAt: now,
        disconnectedAt: null,
      })
      .onConflictDoNothing({
        target: [googleAccounts.userId, googleAccounts.googleSubject],
      });

    // Lock the identity before inspecting or changing its credentials.
    const [account] = await tx
      .select({
        id: googleAccounts.id,
        status: googleAccounts.status,
      })
      .from(googleAccounts)
      .where(
        and(
          eq(googleAccounts.userId, input.userId),
          eq(googleAccounts.googleSubject, input.googleSubject),
        ),
      )
      .for("update");

    if (!account) {
      throw new Error("Failed to persist Google account");
    }

    const [existingCredentials] = await tx
      .select()
      .from(googleCredentials)
      .where(eq(googleCredentials.googleAccountId, account.id))
      .for("update");

    let refreshToken = input.refreshToken;

    // A previously invalid refresh token must never be reused.
    if (account.status === "reauth_required" && !refreshToken) {
      throw new Error(
        "Google must provide a new refresh token to restore this account",
      );
    }

    // For an ordinary reconnect, Google may omit the refresh token.
    // Reuse the previous token only when the account wasn't marked
    // as requiring reauthentication.
    if (
      !refreshToken &&
      existingCredentials &&
      account.status === "connected"
    ) {
      const previousTokens = decryptGoogleTokens(account.id, {
        ciphertext: existingCredentials.ciphertext,
        nonce: existingCredentials.nonce,
        authTag: existingCredentials.authTag,
        encryptionKeyVersion: existingCredentials.encryptionKeyVersion,
      });

      refreshToken = previousTokens.refreshToken;
    }

    if (!refreshToken) {
      throw new Error(
        "Google did not provide a refresh token. Reauthorize with consent to enable offline access.",
      );
    }

    const encrypted = encryptGoogleTokens(account.id, {
      accessToken: input.accessToken,
      refreshToken,
    });

    // Replace credentials and invalidate every previous refresh worker.
    if (existingCredentials) {
      await tx
        .update(googleCredentials)
        .set({
          ...encrypted,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          credentialVersion: sql`${googleCredentials.credentialVersion} + 1`,
          refreshLeaseToken: null,
          refreshLeaseExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(googleCredentials.googleAccountId, account.id));
    } else {
      await tx.insert(googleCredentials).values({
        googleAccountId: account.id,
        ...encrypted,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Mark the account connected only after valid credentials are ready.
    await tx
      .update(googleAccounts)
      .set({
        email: input.email,
        displayName: input.displayName,
        status: "connected",
        grantedScopes: input.grantedScopes,
        lastConnectedAt: now,
        disconnectedAt: null,
        updatedAt: now,
      })
      .where(eq(googleAccounts.id, account.id));

    return {
      googleAccountId: account.id,
    };
  });
}

export async function getGoogleAccountsForUser(userId: string) {
  return db
    .select({
      id: googleAccounts.id,
      email: googleAccounts.email,
      displayName: googleAccounts.displayName,
      status: googleAccounts.status,
      grantedScopes: googleAccounts.grantedScopes,
      connectedAt: googleAccounts.connectedAt,
      lastConnectedAt: googleAccounts.lastConnectedAt,
      disconnectedAt: googleAccounts.disconnectedAt,
    })
    .from(googleAccounts)
    .where(eq(googleAccounts.userId, userId))
    .orderBy(desc(googleAccounts.createdAt));
}

export async function getGoogleAccountForUser(
  userId: string,
  googleAccountId: string,
) {
  const [account] = await db
    .select({
      id: googleAccounts.id,
      userId: googleAccounts.userId,
      googleSubject: googleAccounts.googleSubject,
      email: googleAccounts.email,
      displayName: googleAccounts.displayName,
      status: googleAccounts.status,
      grantedScopes: googleAccounts.grantedScopes,
      connectedAt: googleAccounts.connectedAt,
      lastConnectedAt: googleAccounts.lastConnectedAt,
      disconnectedAt: googleAccounts.disconnectedAt,
    })
    .from(googleAccounts)
    .where(
      and(
        eq(googleAccounts.id, googleAccountId),
        eq(googleAccounts.userId, userId),
      ),
    )
    .limit(1);

  return account ?? null;
}

/**
 * Disconnects an account and invalidates any in-flight refresh worker.
 */

export async function disconnectGoogleAccount(
  userId: string,
  googleAccountId: string,
) {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({
        id: googleAccounts.id,
      })
      .from(googleAccounts)
      .where(
        and(
          eq(googleAccounts.id, googleAccountId),
          eq(googleAccounts.userId, userId),
          or(
            eq(googleAccounts.status, "connected"),
            eq(googleAccounts.status, "reauth_required"),
          ),
        ),
      )
      .for("update");

    if (!account) return null;

    const now = new Date();

    // Invalidate any in-flight refresh worker.
    await tx
      .update(googleCredentials)
      .set({
        credentialVersion: sql`${googleCredentials.credentialVersion} + 1`,
        refreshLeaseToken: null,
        refreshLeaseExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(googleCredentials.googleAccountId, googleAccountId));

    const [disconnectedAccount] = await tx
      .update(googleAccounts)
      .set({
        status: "disconnected",
        disconnectedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(googleAccounts.id, googleAccountId),
          eq(googleAccounts.userId, userId),
          or(
            eq(googleAccounts.status, "connected"),
            eq(googleAccounts.status, "reauth_required"),
          ),
        ),
      )
      .returning({
        id: googleAccounts.id,
      });

    return disconnectedAccount ?? null;
  });
}

export async function getGoogleAccountCredentialsForUser(
  userId: string,
  requiredScope: string,
  googleAccountId?: string,
) {
  const conditions = [
    eq(googleAccounts.userId, userId),
    or(
      eq(googleAccounts.status, "connected"),
      eq(googleAccounts.status, "reauth_required"),
    ),
  ];

  if (googleAccountId) {
    conditions.push(eq(googleAccounts.id, googleAccountId));
  }

  const accounts = await db
    .select({
      id: googleAccounts.id,
      status: googleAccounts.status,
      email: googleAccounts.email,
      grantedScopes: googleAccounts.grantedScopes,
      ciphertext: googleCredentials.ciphertext,
      nonce: googleCredentials.nonce,
      authTag: googleCredentials.authTag,
      encryptionKeyVersion: googleCredentials.encryptionKeyVersion,
      accessTokenExpiresAt: googleCredentials.accessTokenExpiresAt,
      credentialVersion: googleCredentials.credentialVersion,
    })
    .from(googleAccounts)
    .innerJoin(
      googleCredentials,
      eq(googleAccounts.id, googleCredentials.googleAccountId),
    )
    .where(and(...conditions))
    .orderBy(desc(googleAccounts.createdAt));

  return (
    accounts.find((account) => account.grantedScopes.includes(requiredScope)) ??
    null
  );
}

export async function getConnectedGoogleAccountForScope(
  userId: string,
  requiredScope: string,
) {
  const credentials = await getGoogleAccountCredentialsForUser(
    userId,
    requiredScope,
  );

  return credentials?.status === "connected" ? { id: credentials.id } : null;
}
