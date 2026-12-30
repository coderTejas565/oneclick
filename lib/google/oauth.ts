import "server-only";

import { google } from "googleapis";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

/**
 * Permissions requested from Google.
 *
 * Gmail: read and modify messages.
 * Calendar: read and manage events, and list calendars.
 * OpenID: identify the connected Google account.
 */
export const GOOGLE_OAUTH_SCOPES = [
  "openid",
  "email",
  "profile",
  GMAIL_SCOPE,
  CALENDAR_SCOPE,
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
] as const;

/**
 * Create a Google OAuth2 client using server-side credentials.
 */
export function createGoogleOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Missing required Google OAuth environment variables");
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

/**
 * Generate Google's authorization URL.
 */
export function getGoogleAuthorizationUrl(state: string): string {
  if (!state) {
    throw new Error("OAuth state is required");
  }

  const oauth2Client = createGoogleOAuthClient();

  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: [...GOOGLE_OAUTH_SCOPES],
    include_granted_scopes: true,
    prompt: "consent select_account",
    state,
  });
}

/**
 * OAuth client dedicated to refreshing Google credentials.
 *
 * Token refresh is a POST request with an ambiguous outcome on timeout.
 * Disable automatic retries and bound the HTTP request duration.
 */
export function createGoogleTokenRefreshClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Missing required Google OAuth environment variables");
  }

  const oauth2Client = new google.auth.OAuth2(
    clientId,
    clientSecret,
    redirectUri,
  );

  const tokenEndpoint = "https://oauth2.googleapis.com/token";

  oauth2Client.transporter.interceptors.request.add({
    resolved: async (config) => {
      if (config.url.toString() === tokenEndpoint) {
        config.timeout = 10_000;

        config.retryConfig = {
          ...config.retryConfig,
          retry: 0,
        };
      }

      return config;
    },
  });

  return oauth2Client;
}
