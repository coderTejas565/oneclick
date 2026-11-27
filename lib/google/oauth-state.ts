import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const STATE_TTL_SECONDS = 10 * 60;

const STATE_COOKIE_NAME = "google_oauth_state";

type OAuthStatePayload = {
  state: string;
  userId: string;
  issuedAt: number;
};

function getSigningKey(): string {
  const secret = process.env.BETTER_AUTH_SECRET;

  if (!secret) {
    throw new Error("BETTER_AUTH_SECRET is not configured");
  }

  return secret;
}

function signPayload(payload: string): string {
  return createHmac("sha256", getSigningKey())
    .update(payload)
    .digest("base64url");
}

export function createOAuthState(userId: string) {
  if (!userId) {
    throw new Error("User ID is required");
  }

  const payload: OAuthStatePayload = {
    state: randomBytes(32).toString("base64url"),
    userId,
    issuedAt: Math.floor(Date.now() / 1000),
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );

  const signature = signPayload(encodedPayload);

  return {
    state: payload.state,
    cookieValue: `${encodedPayload}.${signature}`,
  };
}

export function verifyOAuthState(
  cookieValue: string | undefined,
  returnedState: string | null,
) {
  if (!cookieValue || !returnedState) {
    return null;
  }

  const [encodedPayload, receivedSignature, ...extra] = cookieValue.split(".");

  if (!encodedPayload || !receivedSignature || extra.length > 0) {
    return null;
  }

  const expectedSignature = signPayload(encodedPayload);

  const receivedBuffer = Buffer.from(receivedSignature);
  const expectedBuffer = Buffer.from(expectedSignature);

  if (
    receivedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(receivedBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as OAuthStatePayload;

    const now = Math.floor(Date.now() / 1000);

    if (
      typeof payload.state !== "string" ||
      typeof payload.userId !== "string" ||
      typeof payload.issuedAt !== "number"
    ) {
      return null;
    }

    if (payload.state !== returnedState) {
      return null;
    }

    if (payload.issuedAt > now || now - payload.issuedAt > STATE_TTL_SECONDS) {
      return null;
    }

    return {
      userId: payload.userId,
      state: payload.state,
    };
  } catch {
    return null;
  }
}

export const GOOGLE_OAUTH_STATE_COOKIE = STATE_COOKIE_NAME;

export const GOOGLE_OAUTH_STATE_MAX_AGE = STATE_TTL_SECONDS;
