import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "@/db/db";
import { googleAccounts, googleCredentials } from "@/db/google-account-schema";

import { encryptGoogleTokens } from "@/lib/google/token-encryption";

import { createEmailFixture } from "@/tests/helpers/email-fixture";

import {
  acquireCredentialRefreshLease,
  persistRefreshedCredentials,
  releaseCredentialRefreshLease,
  markGoogleAccountReauthRequired,
  persistGoogleConnection,
  disconnectGoogleAccount,
} from "@/db/repositories/google-account.repository";

const fixtures: Array<{ cleanup: () => Promise<void> }> = [];

async function createCredentialFixture() {
  const fixture = await createEmailFixture();
  fixtures.push(fixture);

  const encrypted = encryptGoogleTokens(fixture.googleAccountId, {
    accessToken: "test-access-token",
    refreshToken: "test-refresh-token",
  });

  await db.insert(googleCredentials).values({
    googleAccountId: fixture.googleAccountId,
    ...encrypted,
    accessTokenExpiresAt: new Date(Date.now() - 60 * 1000),
  });

  return fixture;
}

async function getAccountIdentity(googleAccountId: string) {
  const [account] = await db
    .select({
      userId: googleAccounts.userId,
      googleSubject: googleAccounts.googleSubject,
      email: googleAccounts.email,
      displayName: googleAccounts.displayName,
      grantedScopes: googleAccounts.grantedScopes,
    })
    .from(googleAccounts)
    .where(eq(googleAccounts.id, googleAccountId))
    .limit(1);

  if (!account) {
    throw new Error("Test Google account not found");
  }

  return account;
}

async function getCredentialState(googleAccountId: string) {
  const [credential] = await db
    .select({
      credentialVersion: googleCredentials.credentialVersion,
      refreshLeaseToken: googleCredentials.refreshLeaseToken,
      refreshLeaseExpiresAt: googleCredentials.refreshLeaseExpiresAt,
    })
    .from(googleCredentials)
    .where(eq(googleCredentials.googleAccountId, googleAccountId))
    .limit(1);

  const [account] = await db
    .select({ status: googleAccounts.status })
    .from(googleAccounts)
    .where(eq(googleAccounts.id, googleAccountId))
    .limit(1);

  return { credential, account };
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.cleanup();
  }
});

describe("Google credential refresh lifecycle", () => {
  it("allows only one concurrent worker to acquire a refresh lease", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const results = await Promise.all([
      acquireCredentialRefreshLease({ googleAccountId }),
      acquireCredentialRefreshLease({ googleAccountId }),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);

    const lease = results.find(Boolean);

    expect(lease).toBeDefined();
    expect(lease?.refreshLeaseToken).toBeTruthy();
    expect(lease?.credentialVersion).toBe(1);
  });

  it("allows a new worker to acquire an expired lease", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const firstLease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(firstLease).not.toBeNull();

    await db
      .update(googleCredentials)
      .set({
        refreshLeaseExpiresAt: new Date(Date.now() - 1_000),
      })
      .where(eq(googleCredentials.googleAccountId, googleAccountId));

    const secondLease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(secondLease).not.toBeNull();
    expect(secondLease?.refreshLeaseToken).not.toBe(
      firstLease?.refreshLeaseToken,
    );
  });

  it("rejects persistence from a worker whose lease expired", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(lease).not.toBeNull();

    await db
      .update(googleCredentials)
      .set({
        refreshLeaseExpiresAt: new Date(Date.now() - 1_000),
      })
      .where(eq(googleCredentials.googleAccountId, googleAccountId));

    const encrypted = encryptGoogleTokens(googleAccountId, {
      accessToken: "stale-access-token",
      refreshToken: "test-refresh-token",
    });

    const result = await persistRefreshedCredentials({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
      encrypted,
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    expect(result).toBeNull();

    const { credential } = await getCredentialState(googleAccountId);

    expect(credential?.credentialVersion).toBe(1);
  });

  it("persists refreshed credentials and increments the version", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(lease).not.toBeNull();

    const encrypted = encryptGoogleTokens(googleAccountId, {
      accessToken: "refreshed-access-token",
      refreshToken: "test-refresh-token",
    });

    const result = await persistRefreshedCredentials({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
      encrypted,
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    expect(result).toBe(2);

    const { credential } = await getCredentialState(googleAccountId);

    expect(credential?.credentialVersion).toBe(2);
    expect(credential?.refreshLeaseToken).toBeNull();
    expect(credential?.refreshLeaseExpiresAt).toBeNull();
  });

  it("does not allow an old worker to release a newer worker's lease", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const firstLease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(firstLease).not.toBeNull();

    await db
      .update(googleCredentials)
      .set({
        refreshLeaseExpiresAt: new Date(Date.now() - 1_000),
      })
      .where(eq(googleCredentials.googleAccountId, googleAccountId));

    const secondLease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(secondLease).not.toBeNull();

    const released = await releaseCredentialRefreshLease({
      googleAccountId,
      credentialVersion: firstLease!.credentialVersion,
      refreshLeaseToken: firstLease!.refreshLeaseToken,
    });

    expect(released).toBe(false);

    const { credential } = await getCredentialState(googleAccountId);

    expect(credential?.refreshLeaseToken).toBe(secondLease?.refreshLeaseToken);
  });

  it("marks an account as reauth_required when the current lease is valid", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(lease).not.toBeNull();

    const result = await markGoogleAccountReauthRequired({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
    });

    expect(result).toBe(true);

    const { account, credential } = await getCredentialState(googleAccountId);

    expect(account?.status).toBe("reauth_required");
    expect(credential?.credentialVersion).toBe(2);
    expect(credential?.refreshLeaseToken).toBeNull();
    expect(credential?.refreshLeaseExpiresAt).toBeNull();
  });

  it("does not mark an account reauth_required using an expired lease", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({
      googleAccountId,
    });

    expect(lease).not.toBeNull();

    await db
      .update(googleCredentials)
      .set({
        refreshLeaseExpiresAt: new Date(Date.now() - 1_000),
      })
      .where(eq(googleCredentials.googleAccountId, googleAccountId));

    const result = await markGoogleAccountReauthRequired({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
    });

    expect(result).toBe(false);

    const { account } = await getCredentialState(googleAccountId);

    expect(account?.status).toBe("connected");
  });

  it("does not reuse credentials when reconnecting a reauth_required account", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({ googleAccountId });
    expect(lease).not.toBeNull();

    await markGoogleAccountReauthRequired({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
    });

    const identity = await getAccountIdentity(googleAccountId);
    const before = await getCredentialState(googleAccountId);

    await expect(
      persistGoogleConnection({
        ...identity,
        accessToken: "new-access-token",
        refreshToken: null,
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
      }),
    ).rejects.toThrow(/new refresh token/i);

    const after = await getCredentialState(googleAccountId);

    expect(after.account?.status).toBe("reauth_required");
    expect(after.credential?.credentialVersion).toBe(
      before.credential?.credentialVersion,
    );
  });

  it("does not reuse credentials when reconnecting a disconnected account", async () => {
    const { userId, googleAccountId } = await createCredentialFixture();

    await disconnectGoogleAccount(userId, googleAccountId);

    const identity = await getAccountIdentity(googleAccountId);

    await expect(
      persistGoogleConnection({
        ...identity,
        accessToken: "new-access-token",
        refreshToken: null,
        accessTokenExpiresAt: new Date(Date.now() + 3600_000),
      }),
    ).rejects.toThrow(/refresh token/i);

    const { account, credential } = await getCredentialState(googleAccountId);

    expect(account?.status).toBe("disconnected");
    expect(credential?.credentialVersion).toBe(2);
  });

  it("reconnects with a fresh token and invalidates the previous lease", async () => {
    const { googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({ googleAccountId });
    expect(lease).not.toBeNull();

    await markGoogleAccountReauthRequired({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
    });

    const identity = await getAccountIdentity(googleAccountId);

    const result = await persistGoogleConnection({
      ...identity,
      accessToken: "fresh-access-token",
      refreshToken: "fresh-refresh-token",
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    expect(result.googleAccountId).toBe(googleAccountId);

    const { account, credential } = await getCredentialState(googleAccountId);

    expect(account?.status).toBe("connected");
    expect(credential?.credentialVersion).toBe(3);
    expect(credential?.refreshLeaseToken).toBeNull();
    expect(credential?.refreshLeaseExpiresAt).toBeNull();
  });

  it("disconnects an account and invalidates its active refresh lease", async () => {
    const { userId, googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({ googleAccountId });
    expect(lease).not.toBeNull();

    const result = await disconnectGoogleAccount(userId, googleAccountId);

    expect(result?.id).toBe(googleAccountId);

    const { account, credential } = await getCredentialState(googleAccountId);

    expect(account?.status).toBe("disconnected");
    expect(credential?.credentialVersion).toBe(2);
    expect(credential?.refreshLeaseToken).toBeNull();
    expect(credential?.refreshLeaseExpiresAt).toBeNull();

    const stalePersistence = await persistRefreshedCredentials({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
      encrypted: encryptGoogleTokens(googleAccountId, {
        accessToken: "stale-access-token",
        refreshToken: "test-refresh-token",
      }),
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    expect(stalePersistence).toBeNull();
  });

  it("allows disconnecting an account requiring reauthentication", async () => {
    const { userId, googleAccountId } = await createCredentialFixture();

    const lease = await acquireCredentialRefreshLease({ googleAccountId });
    expect(lease).not.toBeNull();

    await markGoogleAccountReauthRequired({
      googleAccountId,
      credentialVersion: lease!.credentialVersion,
      refreshLeaseToken: lease!.refreshLeaseToken,
    });

    const result = await disconnectGoogleAccount(userId, googleAccountId);

    expect(result?.id).toBe(googleAccountId);

    const { account, credential } = await getCredentialState(googleAccountId);

    expect(account?.status).toBe("disconnected");
    expect(credential?.credentialVersion).toBe(3);
    expect(credential?.refreshLeaseToken).toBeNull();
  });

  it("does not acquire a refresh lease when another worker has already refreshed the token", async () => {
    const fixture = await createCredentialFixture();

    const firstLease = await acquireCredentialRefreshLease({
      googleAccountId: fixture.googleAccountId,
    });

    expect(firstLease).not.toBeNull();

    if (!firstLease) {
      throw new Error("Expected the first worker to acquire the lease");
    }

    const encrypted = encryptGoogleTokens(fixture.googleAccountId, {
      accessToken: "new-access-token",
      refreshToken: "test-refresh-token",
    });

    const persistedVersion = await persistRefreshedCredentials({
      googleAccountId: fixture.googleAccountId,
      credentialVersion: firstLease.credentialVersion,
      refreshLeaseToken: firstLease.refreshLeaseToken,
      encrypted,
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    expect(persistedVersion).not.toBeNull();

    const secondLease = await acquireCredentialRefreshLease({
      googleAccountId: fixture.googleAccountId,
    });

    expect(secondLease).toBeNull();
  });
});
