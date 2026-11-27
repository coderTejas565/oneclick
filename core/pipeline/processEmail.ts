import { getGoogleClient } from "@/lib/google/client";

import { getGoogleAccountCredentialsForUser } from "@/db/repositories/google-account.repository";

import {
  getEmailByProviderMessageId,
  saveProcessedEmail,
} from "@/db/repositories/email.repository";

import { normalizeEmail } from "../email/normalize";
import { classifyEmail } from "../ai/classifyEmail";
import { cleanEmail } from "../email/cleanEmail";

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

export async function processEmail(userId: string, emailId: string) {
  try {
    // 1. Resolve the connected Gmail account.
    const account = await getGoogleAccountCredentialsForUser(
      userId,
      GMAIL_SCOPE,
    );

    if (!account) {
      throw new Error("No connected Google account with Gmail access");
    }

    // 2. Check whether this Gmail message is already persisted.
    const existingEmail = await getEmailByProviderMessageId(
      account.id,
      emailId,
    );

    if (existingEmail) {
      return existingEmail.email;
    }

    // 3. Get a Gmail client for this exact account.
    const gmail = await getGoogleClient(userId, "gmail", account.id);

    // 4. Fetch the complete Gmail message.
    const response = await gmail.users.messages.get({
      userId: "me",
      id: emailId,
      format: "full",
    });

    const rawEmail = response.data;

    if (!rawEmail) {
      throw new Error("Email not found in Gmail");
    }

    // 5. Normalize the Gmail response.
    const normalized = normalizeEmail(rawEmail);

    if (!normalized.providerThreadId) {
      throw new Error("Gmail message has no thread ID");
    }

    if (!normalized.fromAddress.email) {
      throw new Error("Gmail message has no valid sender address");
    }

    // 6. Clean the message body.
    normalized.bodyText = cleanEmail(normalized.bodyText ?? "");

    if (!normalized.bodyText && !normalized.subject) {
      throw new Error("Invalid normalized email");
    }

    // 7. Classify the email.
    // classifyEmail already provides a fallback on AI failures.
    const analysis = await classifyEmail({
      subject: normalized.subject ?? "",
      body: normalized.bodyText ?? "",
    });

    // 8. Extract the first meaningful suggested action.
    type EmailAction = {
      type: string;
      title?: string;
      details?: string;
    };

    const actions: EmailAction[] = Array.isArray(analysis.actions)
      ? analysis.actions
      : [];

    const firstAction = actions.find(
      (action: EmailAction) => action.type !== "none",
    );

    const suggestedAction = firstAction
      ? [firstAction.type, firstAction.title, firstAction.details]
          .filter(Boolean)
          .join(": ")
      : null;

    // 9. Persist email, thread and classification atomically.
    const savedEmail = await saveProcessedEmail({
      ...normalized,
      googleAccountId: account.id,
      classification: {
        category: analysis.category,
        priority: analysis.priority,
        summary: analysis.summary ?? null,
        actionRequired: analysis.actionRequired,
        suggestedAction,
        confidence:
          typeof analysis.confidence === "number" &&
          Number.isFinite(analysis.confidence) &&
          analysis.confidence >= 0 &&
          analysis.confidence <= 1
            ? analysis.confidence
            : null,
        modelProvider: "google",
        modelName: "gemini-2.5-flash",
        promptVersion: "v1",
        metadata: analysis,
      },
    });

    return savedEmail;
  } catch (error) {
    console.error("processEmail error:", error);

    throw new Error(
      "Failed to process email: " +
        (error instanceof Error ? error.message : "Unknown error"),
    );
  }
}
