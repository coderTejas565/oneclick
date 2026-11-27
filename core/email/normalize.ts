import type { EmailAddress } from "@/db/email-schema";

function getHeader(headers: any[], name: string): string {
  return (
    headers?.find((header) => header.name?.toLowerCase() === name.toLowerCase())
      ?.value ?? ""
  );
}

function parseAddressList(value: string): EmailAddress[] {
  if (!value) return [];

  // Split commas without breaking quoted names or angle-bracket addresses.
  const addresses: string[] = [];
  let current = "";
  let inQuotes = false;
  let angleDepth = 0;

  for (const char of value) {
    if (char === '"') inQuotes = !inQuotes;
    if (!inQuotes && char === "<") angleDepth++;
    if (!inQuotes && char === ">") angleDepth--;

    if (char === "," && !inQuotes && angleDepth === 0) {
      addresses.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }

  if (current.trim()) addresses.push(current.trim());

  return addresses
    .map((entry): EmailAddress | null => {
      const match = entry.match(/^(.*?)\s*<([^<>]+)>$/);

      if (match) {
        const name = match[1].trim().replace(/^["']|["']$/g, "");
        const email = match[2].trim();

        return {
          ...(name ? { name } : {}),
          email,
        };
      }

      const email = entry.trim();

      if (!email.includes("@")) return null;

      return { email };
    })
    .filter((address): address is EmailAddress => address !== null);
}

function decodeBase64(data?: string): string {
  if (!data) return "";

  return Buffer.from(data, "base64url").toString("utf-8");
}

function extractBody(payload: any): string {
  if (!payload) return "";

  if (payload.body?.data) {
    return decodeBase64(payload.body.data);
  }

  const parts = payload.parts ?? [];

  const textPart = parts.find((part: any) => part.mimeType === "text/plain");

  if (textPart?.body?.data) {
    return decodeBase64(textPart.body.data);
  }

  const htmlPart = parts.find((part: any) => part.mimeType === "text/html");

  if (htmlPart?.body?.data) {
    return decodeBase64(htmlPart.body.data);
  }

  for (const part of parts) {
    if (part.parts) {
      const nested = extractBody(part);
      if (nested) return nested;
    }
  }

  return "";
}

function hasAttachments(payload: any): boolean {
  if (!payload) return false;

  if (payload.filename) return true;

  return (payload.parts ?? []).some((part: any) => hasAttachments(part));
}

export function normalizeEmail(email: any) {
  const headers = email.payload?.headers ?? [];
  const labels: string[] = email.labelIds ?? [];

  const receivedAt = new Date(Number(email.internalDate));

  if (!email.internalDate || Number.isNaN(receivedAt.getTime())) {
    throw new Error("Gmail message has an invalid internalDate");
  }

  return {
    providerMessageId: email.id,
    providerThreadId: email.threadId,

    fromAddress: parseAddressList(getHeader(headers, "From"))[0] ?? {
      email: "",
    },

    toAddresses: parseAddressList(getHeader(headers, "To")),
    ccAddresses: parseAddressList(getHeader(headers, "Cc")),
    bccAddresses: parseAddressList(getHeader(headers, "Bcc")),
    replyToAddresses: parseAddressList(getHeader(headers, "Reply-To")),

    subject: getHeader(headers, "Subject") || null,
    snippet: email.snippet ?? "",
    bodyText: extractBody(email.payload),

    receivedAt,

    labels,
    isUnread: labels.includes("UNREAD"),
    isStarred: labels.includes("STARRED"),
    hasAttachments: hasAttachments(email.payload),

    providerHistoryId: email.historyId ?? null,
    providerUpdatedAt: null,
  };
}
