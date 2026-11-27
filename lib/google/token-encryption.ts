import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const NONCE_LENGTH = 12;
const KEY_VERSION = 1;

export type GoogleTokenBundle = {
  accessToken: string;
  refreshToken: string | null;
};

type EncryptedGoogleTokens = {
  ciphertext: Buffer;
  nonce: Buffer;
  authTag: Buffer;
  encryptionKeyVersion: number;
};

function getEncryptionKey(): Buffer {
  const encodedKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

  if (!encodedKey) {
    throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY is not configured");
  }

  const key = Buffer.from(encodedKey, "base64");

  if (key.length !== 32 || key.toString("base64") !== encodedKey) {
    throw new Error(
      "GOOGLE_TOKEN_ENCRYPTION_KEY must be a valid base64-encoded 32-byte key",
    );
  }

  return key;
}

function getAdditionalAuthenticatedData(googleAccountId: string): Buffer {
  return Buffer.from(
    `oneclick:google-credentials:v1:${googleAccountId}`,
    "utf8",
  );
}

export function encryptGoogleTokens(
  googleAccountId: string,
  tokens: GoogleTokenBundle,
): EncryptedGoogleTokens {
  if (!googleAccountId || !tokens.accessToken) {
    throw new Error("Google account ID and access token are required");
  }

  const key = getEncryptionKey();
  const nonce = randomBytes(NONCE_LENGTH);

  const cipher = createCipheriv(ALGORITHM, key, nonce);

  cipher.setAAD(getAdditionalAuthenticatedData(googleAccountId));

  const plaintext = Buffer.from(JSON.stringify(tokens), "utf8");

  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);

  const authTag = cipher.getAuthTag();

  return {
    ciphertext,
    nonce,
    authTag,
    encryptionKeyVersion: KEY_VERSION,
  };
}

export function decryptGoogleTokens(
  googleAccountId: string,
  encrypted: EncryptedGoogleTokens,
): GoogleTokenBundle {
  if (encrypted.encryptionKeyVersion !== KEY_VERSION) {
    throw new Error(
      `Unsupported Google token encryption key version: ${encrypted.encryptionKeyVersion}`,
    );
  }

  const key = getEncryptionKey();

  const decipher = createDecipheriv(ALGORITHM, key, encrypted.nonce);

  decipher.setAAD(getAdditionalAuthenticatedData(googleAccountId));

  decipher.setAuthTag(encrypted.authTag);

  const plaintext = Buffer.concat([
    decipher.update(encrypted.ciphertext),
    decipher.final(),
  ]);

  const tokens: unknown = JSON.parse(plaintext.toString("utf8"));

  if (
    typeof tokens !== "object" ||
    tokens === null ||
    !("accessToken" in tokens) ||
    typeof tokens.accessToken !== "string" ||
    !("refreshToken" in tokens) ||
    !(typeof tokens.refreshToken === "string" || tokens.refreshToken === null)
  ) {
    throw new Error("Invalid decrypted Google token payload");
  }

  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
}
