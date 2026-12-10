import { getGoogleClient } from "@/lib/google/client";
import { ingestEmail } from "@/db/repositories/email-ingestion.repository";

import { normalizeEmail } from "../email/normalize";

export async function processEmail(
  userId: string,
  googleAccountId: string,
  emailId: string,
) {
  try {
    const gmail = await getGoogleClient(userId, "gmail", googleAccountId);

    const response = await gmail.users.messages.get({
      userId: "me",
      id: emailId,
      format: "full",
    });

    const rawEmail = response.data;

    if (!rawEmail) {
      throw new Error("Email not found in Gmail");
    }

    const normalized = normalizeEmail(rawEmail);

    const providerMessageId = normalized.providerMessageId;
    const providerThreadId = normalized.providerThreadId;

    if (!providerMessageId) {
      throw new Error("Gmail message has no ID");
    }

    if (!providerThreadId) {
      throw new Error("Gmail message has no thread ID");
    }

    if (!normalized.fromAddress.email) {
      throw new Error("Gmail message has no valid sender address");
    }

    if (!normalized.bodyText && !normalized.subject) {
      throw new Error("Invalid normalized email");
    }

    return await ingestEmail({
      ...normalized,
      providerMessageId,
      providerThreadId,
      googleAccountId,
    });
  } catch (error) {
    console.error("processEmail error:", error);

    throw new Error(
      "Failed to process email: " +
        (error instanceof Error ? error.message : "Unknown error"),
    );
  }
}
