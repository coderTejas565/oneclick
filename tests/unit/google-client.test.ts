import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  acquireCredentialRefreshLease: vi.fn(),
  getGoogleAccountCredentialsForUser: vi.fn(),
  markGoogleAccountReauthRequired: vi.fn(),
  persistRefreshedCredentials: vi.fn(),
  releaseCredentialRefreshLease: vi.fn(),

  decryptGoogleTokens: vi.fn(),
  encryptGoogleTokens: vi.fn(),

  createGoogleOAuthClient: vi.fn(),
  setCredentials: vi.fn(),
  refreshAccessToken: vi.fn(),

  gmail: vi.fn(),
  calendar: vi.fn(),
}));

vi.mock("googleapis", () => ({
  google: {
    gmail: mocks.gmail,
    calendar: mocks.calendar,
  },
}));

vi.mock("@/db/repositories/google-account.repository", () => ({
  acquireCredentialRefreshLease: mocks.acquireCredentialRefreshLease,
  getGoogleAccountCredentialsForUser: mocks.getGoogleAccountCredentialsForUser,
  markGoogleAccountReauthRequired: mocks.markGoogleAccountReauthRequired,
  persistRefreshedCredentials: mocks.persistRefreshedCredentials,
  releaseCredentialRefreshLease: mocks.releaseCredentialRefreshLease,
}));

vi.mock("@/lib/google/token-encryption", () => ({
  decryptGoogleTokens: mocks.decryptGoogleTokens,
  encryptGoogleTokens: mocks.encryptGoogleTokens,
}));

vi.mock("@/lib/google/oauth", () => ({
  createGoogleOAuthClient: mocks.createGoogleOAuthClient,
  createGoogleTokenRefreshClient: mocks.createGoogleOAuthClient,
}));

import {
  getGoogleClient,
  GoogleCredentialRefreshError,
  GoogleReauthenticationRequiredError,
} from "@/lib/google/client";

const accountId = "google-account-1";
const userId = "user-1";

const oldTokens = {
  accessToken: "old-access-token",
  refreshToken: "old-refresh-token",
};

const freshTokens = {
  accessToken: "new-access-token",
  refreshToken: "new-refresh-token",
};

const freshExpiry = () => new Date(Date.now() + 5 * 60_000);

function createCredentials(expiresAt: Date) {
  return {
    id: accountId,
    ciphertext: "old-ciphertext",
    nonce: "old-nonce",
    authTag: "old-auth-tag",
    encryptionKeyVersion: 1,
    accessTokenExpiresAt: expiresAt,
  };
}

const lease = {
  googleAccountId: accountId,
  credentialVersion: 1,
  refreshLeaseToken: "refresh-lease-token",
  refreshLeaseExpiresAt: freshExpiry(),
  ciphertext: "old-ciphertext",
  nonce: "old-nonce",
  authTag: "old-auth-tag",
  encryptionKeyVersion: 1,
  accessTokenExpiresAt: new Date(Date.now() - 60_000),
};

const gmailService = {
  users: {
    messages: {
      list: vi.fn(),
    },
  },
};

const calendarService = {
  events: {
    list: vi.fn(),
  },
};

describe("getGoogleClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(freshExpiry()),
    );

    mocks.acquireCredentialRefreshLease.mockResolvedValue(lease);
    mocks.markGoogleAccountReauthRequired.mockResolvedValue(true);
    mocks.persistRefreshedCredentials.mockResolvedValue(2);
    mocks.releaseCredentialRefreshLease.mockResolvedValue(undefined);

    mocks.decryptGoogleTokens.mockImplementation((_id, encrypted) => {
      if (encrypted.ciphertext === "fresh-ciphertext") {
        return freshTokens;
      }

      return oldTokens;
    });

    mocks.encryptGoogleTokens.mockReturnValue({
      ciphertext: "fresh-ciphertext",
      nonce: "fresh-nonce",
      authTag: "fresh-auth-tag",
      encryptionKeyVersion: 1,
    });

    mocks.setCredentials.mockReset();

    mocks.refreshAccessToken.mockResolvedValue({
      credentials: {
        access_token: freshTokens.accessToken,
        refresh_token: freshTokens.refreshToken,
        expiry_date: Date.now() + 5 * 60_000,
      },
    });

    mocks.createGoogleOAuthClient.mockReturnValue({
      setCredentials: mocks.setCredentials,
      refreshAccessToken: mocks.refreshAccessToken,
    });

    mocks.gmail.mockReturnValue(gmailService);
    mocks.calendar.mockReturnValue(calendarService);
  });

  it("uses a fresh access token without acquiring a refresh lease", async () => {
    const result = await getGoogleClient(userId, "gmail");

    expect(result).toBe(gmailService);

    expect(mocks.getGoogleAccountCredentialsForUser).toHaveBeenCalledWith(
      userId,
      "https://www.googleapis.com/auth/gmail.modify",
      undefined,
    );

    expect(mocks.acquireCredentialRefreshLease).not.toHaveBeenCalled();
    expect(mocks.refreshAccessToken).not.toHaveBeenCalled();

    expect(mocks.setCredentials).toHaveBeenCalledWith({
      access_token: oldTokens.accessToken,
    });
  });

  it("refreshes an expired token and persists the encrypted credentials", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(new Date(Date.now() - 60_000)),
    );

    const result = await getGoogleClient(userId, "gmail");

    expect(result).toBe(gmailService);

    expect(mocks.acquireCredentialRefreshLease).toHaveBeenCalledWith({
      googleAccountId: accountId,
    });

    expect(mocks.setCredentials).toHaveBeenCalledWith({
      refresh_token: oldTokens.refreshToken,
    });

    expect(mocks.refreshAccessToken).toHaveBeenCalledTimes(1);

    expect(mocks.encryptGoogleTokens).toHaveBeenCalledWith(accountId, {
      accessToken: freshTokens.accessToken,
      refreshToken: freshTokens.refreshToken,
    });

    expect(mocks.persistRefreshedCredentials).toHaveBeenCalledWith(
      expect.objectContaining({
        googleAccountId: accountId,
        credentialVersion: lease.credentialVersion,
        refreshLeaseToken: lease.refreshLeaseToken,
        encrypted: expect.objectContaining({
          ciphertext: "fresh-ciphertext",
        }),
        accessTokenExpiresAt: expect.any(Date),
      }),
    );

    expect(mocks.releaseCredentialRefreshLease).not.toHaveBeenCalled();
  });

  it("waits for another worker when it cannot acquire the refresh lease", async () => {
    mocks.getGoogleAccountCredentialsForUser
      .mockResolvedValueOnce(createCredentials(new Date(Date.now() - 60_000)))
      .mockResolvedValueOnce({
        ...createCredentials(freshExpiry()),
        ciphertext: "fresh-ciphertext",
      });

    mocks.acquireCredentialRefreshLease.mockResolvedValue(null);

    const result = await getGoogleClient(userId, "gmail");

    expect(result).toBe(gmailService);
    expect(mocks.acquireCredentialRefreshLease).toHaveBeenCalledTimes(1);
    expect(mocks.refreshAccessToken).not.toHaveBeenCalled();
    expect(mocks.persistRefreshedCredentials).not.toHaveBeenCalled();

    expect(mocks.setCredentials).toHaveBeenCalledWith({
      access_token: freshTokens.accessToken,
    });
  });

  it("marks the account as requiring reauthentication on invalid_grant", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(new Date(Date.now() - 60_000)),
    );

    const invalidGrantError = Object.assign(new Error("invalid_grant"), {
      response: {
        data: {
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        },
      },
    });

    mocks.refreshAccessToken.mockRejectedValue(invalidGrantError);

    await expect(getGoogleClient(userId, "gmail")).rejects.toBeInstanceOf(
      GoogleReauthenticationRequiredError,
    );

    expect(mocks.markGoogleAccountReauthRequired).toHaveBeenCalledWith({
      googleAccountId: accountId,
      credentialVersion: lease.credentialVersion,
      refreshLeaseToken: lease.refreshLeaseToken,
    });

    expect(mocks.persistRefreshedCredentials).not.toHaveBeenCalled();
    expect(mocks.releaseCredentialRefreshLease).not.toHaveBeenCalled();
  });

  it("releases the lease when a transient refresh failure occurs", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(new Date(Date.now() - 60_000)),
    );

    mocks.refreshAccessToken.mockRejectedValue(
      new Error("Google temporarily unavailable"),
    );

    await expect(getGoogleClient(userId, "gmail")).rejects.toBeInstanceOf(
      GoogleCredentialRefreshError,
    );

    expect(mocks.releaseCredentialRefreshLease).toHaveBeenCalledWith({
      googleAccountId: accountId,
      credentialVersion: lease.credentialVersion,
      refreshLeaseToken: lease.refreshLeaseToken,
    });

    expect(mocks.markGoogleAccountReauthRequired).not.toHaveBeenCalled();
  });

  it("supports calendar clients using the calendar scope", async () => {
    const result = await getGoogleClient(userId, "calendar");

    expect(result).toBe(calendarService);

    expect(mocks.getGoogleAccountCredentialsForUser).toHaveBeenCalledWith(
      userId,
      "https://www.googleapis.com/auth/calendar.events",
      undefined,
    );

    expect(mocks.calendar).toHaveBeenCalledWith({
      version: "v3",
      auth: expect.any(Object),
    });
  });

  it("throws when no connected account has the requested scope", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(null);

    await expect(getGoogleClient(userId, "gmail")).rejects.toThrow(
      "No connected Google account with gmail access was found",
    );

    expect(mocks.acquireCredentialRefreshLease).not.toHaveBeenCalled();
  });

  it("preserves the refresh error when lease release also fails", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(new Date(Date.now() - 60_000)),
    );

    mocks.refreshAccessToken.mockRejectedValue(
      new Error("Google temporarily unavailable"),
    );

    mocks.releaseCredentialRefreshLease.mockRejectedValue(
      new Error("Database unavailable during lease release"),
    );

    await expect(getGoogleClient(userId, "gmail")).rejects.toBeInstanceOf(
      GoogleCredentialRefreshError,
    );

    expect(mocks.releaseCredentialRefreshLease).toHaveBeenCalledTimes(1);
  });

  it("waits for the newer worker when its lease is no longer valid", async () => {
    mocks.getGoogleAccountCredentialsForUser
      .mockResolvedValueOnce(createCredentials(new Date(Date.now() - 60_000)))
      .mockResolvedValueOnce({
        ...createCredentials(freshExpiry()),
        ciphertext: "fresh-ciphertext",
      });

    mocks.persistRefreshedCredentials.mockResolvedValue(null);

    const result = await getGoogleClient(userId, "gmail");

    expect(result).toBe(gmailService);
    expect(mocks.persistRefreshedCredentials).toHaveBeenCalledTimes(1);

    expect(mocks.setCredentials).toHaveBeenCalledWith({
      access_token: freshTokens.accessToken,
    });

    expect(mocks.releaseCredentialRefreshLease).not.toHaveBeenCalled();
  });

  it("requires reauthentication when the stored refresh token is missing", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(new Date(Date.now() - 60_000)),
    );

    mocks.decryptGoogleTokens.mockReturnValue({
      accessToken: oldTokens.accessToken,
      refreshToken: null,
    });

    await expect(getGoogleClient(userId, "gmail")).rejects.toBeInstanceOf(
      GoogleReauthenticationRequiredError,
    );

    expect(mocks.markGoogleAccountReauthRequired).toHaveBeenCalledWith({
      googleAccountId: accountId,
      credentialVersion: lease.credentialVersion,
      refreshLeaseToken: lease.refreshLeaseToken,
    });

    expect(mocks.refreshAccessToken).not.toHaveBeenCalled();
    expect(mocks.persistRefreshedCredentials).not.toHaveBeenCalled();
  });

  it("releases the lease when refreshed credentials cannot be persisted", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(
      createCredentials(new Date(Date.now() - 60_000)),
    );

    mocks.persistRefreshedCredentials.mockRejectedValue(
      new Error("Database unavailable"),
    );

    await expect(getGoogleClient(userId, "gmail")).rejects.toBeInstanceOf(
      GoogleCredentialRefreshError,
    );

    expect(mocks.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(mocks.persistRefreshedCredentials).toHaveBeenCalledTimes(1);

    expect(mocks.releaseCredentialRefreshLease).toHaveBeenCalledWith({
      googleAccountId: accountId,
      credentialVersion: lease.credentialVersion,
      refreshLeaseToken: lease.refreshLeaseToken,
    });

    expect(mocks.markGoogleAccountReauthRequired).not.toHaveBeenCalled();
  });
});
