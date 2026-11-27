import { headers } from "next/headers";
import { NextResponse } from "next/server";

import { auth } from "@/lib/auth";

import { getGoogleAuthorizationUrl } from "@/lib/google/oauth";

import {
  createOAuthState,
  GOOGLE_OAUTH_STATE_COOKIE,
  GOOGLE_OAUTH_STATE_MAX_AGE,
} from "@/lib/google/oauth-state";

export async function GET() {
  // 1. Require an authenticated OneClick user.
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    return NextResponse.redirect(new URL("/login", process.env.APP_URL));
  }

  // 2. Generate a signed state bound to this user.
  const { state, cookieValue } = createOAuthState(session.user.id);

  // 3. Generate Google's authorization URL.
  const authorizationUrl = getGoogleAuthorizationUrl(state);

  // 4. Redirect the browser to Google.
  const response = NextResponse.redirect(authorizationUrl);

  // 5. Store state securely for callback verification.
  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/google/oauth/callback",
    maxAge: GOOGLE_OAUTH_STATE_MAX_AGE,
  });

  return response;
}
