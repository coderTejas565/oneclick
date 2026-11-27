import { headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/lib/auth";

import {
  createGoogleOAuthClient,
  GOOGLE_OAUTH_SCOPES,
} from "@/lib/google/oauth";

import {
  GOOGLE_OAUTH_STATE_COOKIE,
  verifyOAuthState,
} from "@/lib/google/oauth-state";

import { persistGoogleConnection } from "@/db/repositories/google-account.repository";

export const runtime = "nodejs";

function redirectToSettings(
  request: NextRequest,
  status: "connected" | "error",
  reason?: string,
) {
  const url = new URL("/app/settings", request.url);

  url.searchParams.set("google", status);

  if (reason) {
    url.searchParams.set("reason", reason);
  }

  const response = NextResponse.redirect(url);

  // Always clear the one-time OAuth state cookie.
  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/google/oauth/callback",
    maxAge: 0,
  });

  return response;
}

export async function GET(request: NextRequest) {
  try {
    // 1. Read Google's callback parameters.
    const code = request.nextUrl.searchParams.get("code");
    const returnedState = request.nextUrl.searchParams.get("state");
    const googleError = request.nextUrl.searchParams.get("error");

    // 2. Verify the signed state cookie and returned state.
    const cookieValue = request.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;

    const verifiedState = verifyOAuthState(cookieValue, returnedState);

    if (!verifiedState) {
      return redirectToSettings(request, "error", "invalid_state");
    }

    // 3. Verify the current OneClick session.
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session || session.user.id !== verifiedState.userId) {
      return redirectToSettings(request, "error", "session_mismatch");
    }

    // 4. Handle the user denying Google's consent request.
    if (googleError) {
      return redirectToSettings(request, "error", "consent_denied");
    }

    if (!code) {
      return redirectToSettings(request, "error", "missing_code");
    }

    // 5. Exchange the authorization code for Google tokens.
    const oauth2Client = createGoogleOAuthClient();

    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.access_token) {
      throw new Error("Google did not return an access token");
    }

    // 6. Verify the Google ID token.
    if (!tokens.id_token) {
      throw new Error("Google did not return an ID token");
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;

    if (!clientId) {
      throw new Error("GOOGLE_CLIENT_ID is not configured");
    }

    const ticket = await oauth2Client.verifyIdToken({
      idToken: tokens.id_token,
      audience: clientId,
    });

    const payload = ticket.getPayload();

    if (
      !payload ||
      !payload.sub ||
      !payload.email ||
      payload.email_verified !== true
    ) {
      throw new Error("Google identity verification failed");
    }

    // 7. Extract the actual granted scopes.
    const grantedScopes = tokens.scope
      ? tokens.scope.split(/\s+/).filter(Boolean)
      : [...GOOGLE_OAUTH_SCOPES];

    // 8. Persist the Google account and encrypted credentials.
    await persistGoogleConnection({
      userId: verifiedState.userId,

      googleSubject: payload.sub,
      email: payload.email,
      displayName: payload.name ?? null,

      grantedScopes,

      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      accessTokenExpiresAt: tokens.expiry_date
        ? new Date(tokens.expiry_date)
        : null,
    });

    // 9. Redirect after successful connection.
    return redirectToSettings(request, "connected");
  } catch {
    // Never log or expose OAuth tokens or callback parameters.
    console.error("Google OAuth callback failed");

    return redirectToSettings(request, "error", "callback_failed");
  }
}