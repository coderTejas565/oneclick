import { describe, expect, it } from "vitest";

import { normalizeEmail } from "@/core/email/normalize";

function encode(value: string) {
  return Buffer.from(value, "utf-8").toString("base64url");
}

function buildEmail(payload: Record<string, unknown>) {
  return {
    id: "gmail-message-1",
    threadId: "gmail-thread-1",
    internalDate: "1796472000000",
    snippet: "Test snippet",
    labelIds: ["INBOX", "UNREAD"],
    payload: {
      headers: [
        { name: "From", value: "Tejas <tejas@example.com>" },
        { name: "Subject", value: "Test email" },
      ],
      ...payload,
    },
  };
}

describe("normalizeEmail", () => {
  it("extracts a root-level plain-text body", () => {
    const result = normalizeEmail(
      buildEmail({
        mimeType: "text/plain",
        body: { data: encode("Hello from plain text") },
      }),
    );

    expect(result.bodyText).toBe("Hello from plain text");
  });

  it("prefers nested plain text over HTML", () => {
    const result = normalizeEmail(
      buildEmail({
        mimeType: "multipart/alternative",
        parts: [
          {
            mimeType: "text/html",
            body: { data: encode("<p>Hello HTML</p>") },
          },
          {
            mimeType: "text/plain",
            body: { data: encode("Hello plain text") },
          },
        ],
      }),
    );

    expect(result.bodyText).toBe("Hello plain text");
  });

  it("extracts plain text from a deeply nested MIME structure", () => {
    const result = normalizeEmail(
      buildEmail({
        mimeType: "multipart/mixed",
        parts: [
          {
            mimeType: "multipart/alternative",
            parts: [
              {
                mimeType: "text/html",
                body: { data: encode("<p>Nested HTML</p>") },
              },
              {
                mimeType: "text/plain",
                body: { data: encode("Nested plain text") },
              },
            ],
          },
        ],
      }),
    );

    expect(result.bodyText).toBe("Nested plain text");
  });

  it("falls back to HTML when plain text is unavailable", () => {
    const result = normalizeEmail(
      buildEmail({
        mimeType: "multipart/alternative",
        parts: [
          {
            mimeType: "text/html",
            body: { data: encode("<p>HTML fallback</p>") },
          },
        ],
      }),
    );

    expect(result.bodyText).toBe("<p>HTML fallback</p>");
  });

  it("does not use attachment content as the email body", () => {
    const result = normalizeEmail(
      buildEmail({
        mimeType: "multipart/mixed",
        parts: [
          {
            mimeType: "text/plain",
            filename: "attachment.txt",
            body: { data: encode("This is an attachment") },
          },
          {
            mimeType: "text/plain",
            body: { data: encode("Actual email body") },
          },
        ],
      }),
    );

    expect(result.bodyText).toBe("Actual email body");
    expect(result.hasAttachments).toBe(true);
  });
});
