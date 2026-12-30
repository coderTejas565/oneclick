import "server-only";

import { google, gmail_v1, calendar_v3 } from "googleapis";

import { AppError } from "@/core/errors/app-error";
import { ERROR_CODES } from "@/core/errors/error-codes";

import {
  acquireCredentialRefreshLease,
  getGoogleAccountCredentialsForUser,
  markGoogleAccountReauthRequired,
  persistRefreshedCredentials,
  releaseCredentialRefreshLease,
} from "@/db/repositories/google-account.repository";

import {
  decryptGoogleTokens,
  encryptGoogleTokens,
} from "@/lib/google/token-encryption";

import {
  createGoogleOAuthClient,
  createGoogleTokenRefreshClient,
} from "@/lib/google/oauth";

const GOOGLE_SCOPES = {
  gmail: "https://www.googleapis.com/auth/gmail.modify",
  calendar: "https://www.googleapis.com/auth/calendar.events",
} as const;

const TOKEN_EXPIRY_SKEW_MS = 60_000;
const REFRESH_WAIT_TIMEOUT_MS = 35_000;
const REFRESH_POLL_INTERVAL_MS = 300;

type GoogleService = keyof typeof GOOGLE_SCOPES;

export class GoogleReauthenticationRequiredError extends AppError {
  constructor() {
    super({
      code: ERROR_CODES.GOOGLE_REAUTHENTICATION_REQUIRED,
      message: "Your Google account needs to be reconnected.",
      statusCode: 409,
    });

    this.name = "GoogleReauthenticationRequiredError";
  }
}

export class GoogleCredentialRefreshError extends AppError {
  constructor() {
    super({
      code: ERROR_CODES.GOOGLE_SERVICE_UNAVAILABLE,
      message:
        "Google authentication is temporarily unavailable. Please try again.",
      statusCode: 503,
    });

    this.name = "GoogleCredentialRefreshError";
  }
}

function isAccessTokenFresh(expiresAt: Date | null): boolean {
  return (
    expiresAt !== null &&
    expiresAt.getTime() > Date.now() + TOKEN_EXPIRY_SKEW_MS
  );
}

function isInvalidGrantError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const candidate = error as {
    response?: {
      data?: {
        error?: unknown;
      };
    };
    message?: unknown;
  };

  return (
    candidate.response?.data?.error === "invalid_grant" ||
    candidate.message === "invalid_grant"
  );
}

function createGoogleServiceClient(
  service: GoogleService,
  accessToken: string,
): gmail_v1.Gmail | calendar_v3.Calendar {
  const oauth2Client = createGoogleOAuthClient();

  // Intentionally omit the refresh token.
  // The database coordinator is the only component allowed to refresh it.
  oauth2Client.setCredentials({
    access_token: accessToken,
  });

  return service === "gmail"
    ? google.gmail({ version: "v1", auth: oauth2Client })
    : google.calendar({ version: "v3", auth: oauth2Client });
}

async function waitForRefreshedCredentials(
  userId: string,
  service: GoogleService,
  googleAccountId: string,
) {
  const deadline = Date.now() + REFRESH_WAIT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const credentials = await getGoogleAccountCredentialsForUser(
      userId,
      GOOGLE_SCOPES[service],
      googleAccountId,
    );

    if (!credentials) {
      throw new GoogleReauthenticationRequiredError();
    }

    if (credentials.status === "reauth_required") {
      throw new GoogleReauthenticationRequiredError();
    }

    if (isAccessTokenFresh(credentials.accessTokenExpiresAt)) {
      const tokens = decryptGoogleTokens(credentials.id, {
        ciphertext: credentials.ciphertext,
        nonce: credentials.nonce,
        authTag: credentials.authTag,
        encryptionKeyVersion: credentials.encryptionKeyVersion,
      });

      return tokens.accessToken;
    }

    await new Promise((resolve) =>
      setTimeout(resolve, REFRESH_POLL_INTERVAL_MS),
    );
  }

  throw new GoogleCredentialRefreshError();
}

async function refreshGoogleAccessToken(
  userId: string,
  service: GoogleService,
  googleAccountId: string,
): Promise<string> {
  const lease = await acquireCredentialRefreshLease({
    googleAccountId,
  });

  // Another worker owns the lease, or the token was refreshed
  // between our initial credential lookup and lease acquisition.
  if (!lease) {
    return waitForRefreshedCredentials(userId, service, googleAccountId);
  }

  let leaseHandled = false;

  try {
    const previousTokens = decryptGoogleTokens(googleAccountId, {
      ciphertext: lease.ciphertext,
      nonce: lease.nonce,
      authTag: lease.authTag,
      encryptionKeyVersion: lease.encryptionKeyVersion,
    });

    // A connected account without a refresh token cannot renew access.
    if (!previousTokens.refreshToken) {
      const marked = await markGoogleAccountReauthRequired({
        googleAccountId,
        credentialVersion: lease.credentialVersion,
        refreshLeaseToken: lease.refreshLeaseToken,
      });

      leaseHandled = true;

      if (marked) {
        throw new GoogleReauthenticationRequiredError();
      }

      // The lease may have become stale because another worker
      // reconnected or refreshed the account.
      return waitForRefreshedCredentials(userId, service, googleAccountId);
    }

    const oauth2Client = createGoogleTokenRefreshClient();

    // Only this coordinator performs refresh operations.
    oauth2Client.setCredentials({
      refresh_token: previousTokens.refreshToken,
    });

    const response = await oauth2Client.refreshAccessToken();
    const refreshedTokens = response.credentials;

    if (!refreshedTokens.access_token || !refreshedTokens.expiry_date) {
      throw new GoogleCredentialRefreshError();
    }

    const encrypted = encryptGoogleTokens(googleAccountId, {
      accessToken: refreshedTokens.access_token,
      refreshToken:
        refreshedTokens.refresh_token ?? previousTokens.refreshToken,
    });

    // Repository persistence is fenced by credentialVersion,
    // refreshLeaseToken, and lease expiry.
    const persistedVersion = await persistRefreshedCredentials({
      googleAccountId,
      credentialVersion: lease.credentialVersion,
      refreshLeaseToken: lease.refreshLeaseToken,
      encrypted,
      accessTokenExpiresAt: new Date(refreshedTokens.expiry_date),
    });

    leaseHandled = true;

    // A newer worker may have acquired the lease or reconnected
    // the account. Never use our unpersisted token in that case.
    if (persistedVersion === null) {
      return waitForRefreshedCredentials(userId, service, googleAccountId);
    }

    return refreshedTokens.access_token;
  } catch (error) {
    if (isInvalidGrantError(error)) {
      const marked = await markGoogleAccountReauthRequired({
        googleAccountId,
        credentialVersion: lease.credentialVersion,
        refreshLeaseToken: lease.refreshLeaseToken,
      });

      leaseHandled = true;

      if (marked) {
        throw new GoogleReauthenticationRequiredError();
      }

      // Another worker may have changed the account state.
      return waitForRefreshedCredentials(userId, service, googleAccountId);
    }

    if (
      error instanceof GoogleReauthenticationRequiredError ||
      error instanceof GoogleCredentialRefreshError
    ) {
      throw error;
    }

    // Never expose raw Google errors or token-related response data.
    throw new GoogleCredentialRefreshError();
  } finally {
    if (!leaseHandled) {
      try {
        await releaseCredentialRefreshLease({
          googleAccountId,
          credentialVersion: lease.credentialVersion,
          refreshLeaseToken: lease.refreshLeaseToken,
        });
      } catch {
        // Preserve the original operation error.
        // The lease expires automatically if release fails.
      }
    }
  }
}

export function getGoogleClient(
  userId: string,
  service: "gmail",
  googleAccountId?: string,
): Promise<gmail_v1.Gmail>;

export function getGoogleClient(
  userId: string,
  service: "calendar",
  googleAccountId?: string,
): Promise<calendar_v3.Calendar>;

export async function getGoogleClient(
  userId: string,
  service: GoogleService,
  googleAccountId?: string,
): Promise<gmail_v1.Gmail | calendar_v3.Calendar> {
  const credentials = await getGoogleAccountCredentialsForUser(
    userId,
    GOOGLE_SCOPES[service],
    googleAccountId,
  );

  if (!credentials) {
    throw new Error(
      `No connected Google account with ${service} access was found`,
    );
  }

  if (credentials.status === "reauth_required") {
    throw new GoogleReauthenticationRequiredError();
  }

  let tokens = decryptGoogleTokens(credentials.id, {
    ciphertext: credentials.ciphertext,
    nonce: credentials.nonce,
    authTag: credentials.authTag,
    encryptionKeyVersion: credentials.encryptionKeyVersion,
  });

  if (!isAccessTokenFresh(credentials.accessTokenExpiresAt)) {
    const accessToken = await refreshGoogleAccessToken(
      userId,
      service,
      credentials.id,
    );

    tokens = {
      ...tokens,
      accessToken,
    };
  }

  return createGoogleServiceClient(service, tokens.accessToken);
}
