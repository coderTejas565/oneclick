import "server-only";

import { google, gmail_v1, calendar_v3 } from "googleapis";

import { getGoogleAccountCredentialsForUser } from "@/db/repositories/google-account.repository";

import {
  decryptGoogleTokens,
  encryptGoogleTokens,
} from "@/lib/google/token-encryption";

import { db } from "@/db/db";
import { googleCredentials } from "@/db/google-account-schema";
import { eq } from "drizzle-orm";

import { createGoogleOAuthClient } from "@/lib/google/oauth";

const GOOGLE_SCOPES = {
  gmail: "https://www.googleapis.com/auth/gmail.modify",
  calendar: "https://www.googleapis.com/auth/calendar.events",
} as const;

type GoogleService = keyof typeof GOOGLE_SCOPES;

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

  const tokens = decryptGoogleTokens(credentials.id, {
    ciphertext: credentials.ciphertext,
    nonce: credentials.nonce,
    authTag: credentials.authTag,
    encryptionKeyVersion: credentials.encryptionKeyVersion,
  });

  const oauth2Client = createGoogleOAuthClient();

  oauth2Client.setCredentials({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    expiry_date: credentials.accessTokenExpiresAt?.getTime(),
  });

  oauth2Client.on("tokens", async (refreshedTokens) => {
    try {
      const encrypted = encryptGoogleTokens(credentials.id, {
        accessToken: refreshedTokens.access_token ?? tokens.accessToken,
        refreshToken: refreshedTokens.refresh_token ?? tokens.refreshToken,
      });

      await db
        .update(googleCredentials)
        .set({
          ...encrypted,
          accessTokenExpiresAt: refreshedTokens.expiry_date
            ? new Date(refreshedTokens.expiry_date)
            : credentials.accessTokenExpiresAt,
          updatedAt: new Date(),
        })
        .where(eq(googleCredentials.googleAccountId, credentials.id));
    } catch (error) {
      console.error("Failed to persist refreshed Google credentials");
      throw error;
    }
  });

  if (
    credentials.accessTokenExpiresAt &&
    credentials.accessTokenExpiresAt.getTime() <= Date.now() + 60_000
  ) {
    await oauth2Client.getAccessToken();
  }

  return service === "gmail"
    ? google.gmail({ version: "v1", auth: oauth2Client })
    : google.calendar({ version: "v3", auth: oauth2Client });
}
