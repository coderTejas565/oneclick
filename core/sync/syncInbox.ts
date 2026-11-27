import { getGoogleClient } from "@/lib/google/client";

import { getGoogleAccountCredentialsForUser } from "@/db/repositories/google-account.repository";

import {
  acquireGmailSyncLease,
  completeGmailSync,
  failGmailSync,
  renewGmailSyncLease,
} from "@/db/repositories/sync.repository";

import { processEmail } from "../pipeline/processEmail";

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

export async function syncInbox(userId: string) {
  // 1. Resolve the connected Gmail account.
  const account = await getGoogleAccountCredentialsForUser(userId, GMAIL_SCOPE);

  if (!account) {
    throw new Error("Gmail not connected");
  }

  // 2. Acquire an exclusive sync lease.
  const lease = await acquireGmailSyncLease(account.id);

  if (!lease) {
    throw new Error("Gmail synchronization is already running");
  }

  const { state, leaseToken } = lease;

  try {
    // 3. Get the Gmail client for this account.
    const gmail = await getGoogleClient(userId, "gmail", account.id);

    // 4. Fetch the first page of messages.
    const response = await gmail.users.messages.list({
      userId: "me",
      maxResults: 20,
    });

    const messages = response.data.messages ?? [];

    let processed = 0;
    let failed = 0;

    // 5. Process messages individually.
    for (const message of messages) {
      if (!message.id) continue;

      const renewed = await renewGmailSyncLease(state.id, leaseToken);

      if (!renewed) {
        throw new Error("Gmail sync lease was lost during processing");
      }

      try {
        await processEmail(userId, message.id);
        processed++;
      } catch (error) {
        failed++;
        console.error("Sync failed for:", message.id, error);
      }
    }

    // 6. Record partial failures without marking the sync successful.
    if (failed > 0) {
      const failedSync = await failGmailSync(
        state.id,
        leaseToken,
        "GMAIL_SYNC_PARTIAL_FAILURE",
      );

      if (!failedSync) {
        throw new Error(
          "Gmail sync lease was lost before failure was recorded",
        );
      }

      return {
        success: false,
        discovered: messages.length,
        processed,
        failed,
      };
    }

    // 7. Complete only when every discovered message was processed.
    const completed = await completeGmailSync(state.id, leaseToken);

    if (!completed) {
      throw new Error("Gmail sync lease was lost before completion");
    }

    return {
      success: true,
      discovered: messages.length,
      processed,
      failed,
    };
  } catch (error) {
    // 8. Release the lease and record failure.
    await failGmailSync(state.id, leaseToken, "GMAIL_SYNC_FAILED");

    throw error;
  }
}
