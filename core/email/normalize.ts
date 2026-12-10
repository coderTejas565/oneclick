import type { EmailAddress } from "@/db/email-schema";

type GmailHeader = {
  name?: string | null;
  value?: string | null;
};

type MimePart = {
  mimeType?: string | null;
  filename?: string | null;
  headers?: GmailHeader[] | null;
  body?: {
    data?: string | null;
  } | null;
  parts?: MimePart[] | null;
};

type GmailMessage = {
  id?: string | null;
  threadId?: string | null;
  internalDate?: string | number | null;
  snippet?: string | null;
  labelIds?: string[] | null;
  historyId?: string | null;
  payload?: MimePart | null;
};

function getHeader(headers: GmailHeader[], name: string): string {
  return (
    headers.find((header) => header.name?.toLowerCase() === name.toLowerCase())
      ?.value ?? ""
  );
}

function parseAddressList(value: string): EmailAddress[] {
  if (!value) return [];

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

  if (current.trim()) {
    addresses.push(current.trim());
  }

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

function decodeBase64(data?: string | null): string {
  if (!data) return "";

  return Buffer.from(data, "base64url").toString("utf-8");
}

function collectBodyParts(
  payload: MimePart,
  result: { plainText: string[]; html: string[] },
): void {
  if (payload.filename) return;

  const data = payload.body?.data;

  if (data) {
    const decoded = decodeBase64(data);

    if (payload.mimeType === "text/plain") {
      result.plainText.push(decoded);
    } else if (payload.mimeType === "text/html") {
      result.html.push(decoded);
    }
  }

  for (const part of payload.parts ?? []) {
    collectBodyParts(part, result);
  }
}

function extractBody(payload: MimePart): string {
  const result = {
    plainText: [] as string[],
    html: [] as string[],
  };

  collectBodyParts(payload, result);

  return result.plainText[0] ?? result.html[0] ?? "";
}

function hasAttachments(payload: MimePart): boolean {
  if (payload.filename) return true;

  return (payload.parts ?? []).some((part) => hasAttachments(part));
}

export function normalizeEmail(email: GmailMessage) {
  const headers = email.payload?.headers ?? [];
  const labels: string[] = email.labelIds ?? [];

  const receivedAt = new Date(Number(email.internalDate));

  if (email.internalDate == null || Number.isNaN(receivedAt.getTime())) {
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
    bodyText: extractBody(email.payload ?? {}),

    receivedAt,

    labels,
    isUnread: labels.includes("UNREAD"),
    isStarred: labels.includes("STARRED"),
    hasAttachments: hasAttachments(email.payload ?? {}),

    providerHistoryId: email.historyId ?? null,
    providerUpdatedAt: null,
  };
}
