import { and, desc, eq } from "drizzle-orm";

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

export async function persistGoogleConnection(
  input: PersistGoogleConnectionInput,
) {
  return db.transaction(async (tx) => {
    const now = new Date();

    // 1. Create the account or reconnect an existing identity.
    const [account] = await tx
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
      .onConflictDoUpdate({
        target: [googleAccounts.userId, googleAccounts.googleSubject],
        set: {
          email: input.email,
          displayName: input.displayName,
          status: "connected",
          grantedScopes: input.grantedScopes,
          lastConnectedAt: now,
          disconnectedAt: null,
          updatedAt: now,
        },
      })
      .returning({
        id: googleAccounts.id,
      });

    if (!account) {
      throw new Error("Failed to persist Google account");
    }

    // 2. Find credentials from a previous connection.
    const [existingCredentials] = await tx
      .select()
      .from(googleCredentials)
      .where(eq(googleCredentials.googleAccountId, account.id))
      .limit(1);

    // 3. Preserve the existing refresh token if Google
    //    doesn't issue a new one during reconnection.
    let refreshToken = input.refreshToken;

    if (!refreshToken && existingCredentials) {
      const previousTokens = decryptGoogleTokens(account.id, {
        ciphertext: existingCredentials.ciphertext,
        nonce: existingCredentials.nonce,
        authTag: existingCredentials.authTag,
        encryptionKeyVersion: existingCredentials.encryptionKeyVersion,
      });

      refreshToken = previousTokens.refreshToken;
    }

    // This application needs offline access for background sync.
    if (!refreshToken) {
      throw new Error(
        "Google did not provide a refresh token. Reauthorize with consent to enable offline access.",
      );
    }

    // 4. Encrypt the new credential bundle.
    const encrypted = encryptGoogleTokens(account.id, {
      accessToken: input.accessToken,
      refreshToken,
    });

    // 5. Insert or update credentials.
    await tx
      .insert(googleCredentials)
      .values({
        googleAccountId: account.id,
        ...encrypted,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: googleCredentials.googleAccountId,
        set: {
          ...encrypted,
          accessTokenExpiresAt: input.accessTokenExpiresAt,
          updatedAt: now,
        },
      });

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

export async function disconnectGoogleAccount(
  userId: string,
  googleAccountId: string,
) {
  const now = new Date();

  const [account] = await db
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
        eq(googleAccounts.status, "connected"),
      ),
    )
    .returning({
      id: googleAccounts.id,
    });

  return account ?? null;
}

export async function getGoogleAccountCredentialsForUser(
  userId: string,
  requiredScope: string,
  googleAccountId?: string,
) {
  const conditions = [
    eq(googleAccounts.userId, userId),
    eq(googleAccounts.status, "connected"),
  ];

  if (googleAccountId) {
    conditions.push(eq(googleAccounts.id, googleAccountId));
  }

  const accounts = await db
    .select({
      id: googleAccounts.id,
      email: googleAccounts.email,
      grantedScopes: googleAccounts.grantedScopes,

      ciphertext: googleCredentials.ciphertext,
      nonce: googleCredentials.nonce,
      authTag: googleCredentials.authTag,
      encryptionKeyVersion: googleCredentials.encryptionKeyVersion,
      accessTokenExpiresAt: googleCredentials.accessTokenExpiresAt,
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
  const [account] = await db
    .select({
      id: googleAccounts.id,
    })
    .from(googleAccounts)
    .where(
      and(
        eq(googleAccounts.userId, userId),
        eq(googleAccounts.status, "connected"),
      ),
    )
    .orderBy(desc(googleAccounts.createdAt));

  // Verify scope using the existing credential lookup.
  if (!account) return null;

  const credentials = await getGoogleAccountCredentialsForUser(
    userId,
    requiredScope,
    account.id,
  );

  return credentials ? { id: credentials.id } : null;
}
