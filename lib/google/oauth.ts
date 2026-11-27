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
