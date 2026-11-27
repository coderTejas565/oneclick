import { getGoogleClient } from "@/lib/google/client";

function encodeSubject(subject: string) {
  return `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
}

function buildRawEmail({
  to,
  subject,
  body,
  messageId,
  references,
}: {
  to: string;
  subject: string;
  body: string;
  messageId: string;
  references: string | null;
}) {
  if (/[\r\n]/.test(to) || /[\r\n]/.test(subject)) {
    throw new Error("Invalid email header value");
  }

  const referenceIds = [...(references?.trim().split(/\s+/) ?? []), messageId];

  const uniqueReferences = [...new Set(referenceIds)].filter(Boolean);

  const email = [
    `To: ${to}`,
    `Subject: ${encodeSubject(subject)}`,
    `In-Reply-To: ${messageId}`,
    `References: ${uniqueReferences.join(" ")}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "MIME-Version: 1.0",
    "",
    body.replace(/\r?\n/g, "\r\n"),
  ].join("\r\n");

  return Buffer.from(email, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function sendReply(
  userId: string,
  {
    googleAccountId,
    originalProviderMessageId,
    providerThreadId,
    to,
    subject,
    body,
  }: {
    googleAccountId: string;
    originalProviderMessageId: string;
    providerThreadId: string;
    to: string;
    subject: string;
    body: string;
  },
) {
  const gmail = await getGoogleClient(userId, "gmail", googleAccountId);

  // Fetch the original RFC Message-ID and References headers.
  const originalMessage = await gmail.users.messages.get({
    userId: "me",
    id: originalProviderMessageId,
    format: "metadata",
    metadataHeaders: ["Message-ID", "References"],
  });

  const headers = originalMessage.data.payload?.headers ?? [];

  const getHeader = (name: string) =>
    headers.find((header) => header.name?.toLowerCase() === name.toLowerCase())
      ?.value ?? null;

  const rfcMessageId = getHeader("Message-ID");

  if (!rfcMessageId) {
    throw new Error("Original email has no Message-ID header");
  }

  const raw = buildRawEmail({
    to,
    subject,
    body,
    messageId: rfcMessageId,
    references: getHeader("References"),
  });

  return gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw,
      threadId: providerThreadId,
    },
  });
}
