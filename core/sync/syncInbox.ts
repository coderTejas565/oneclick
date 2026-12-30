import { getGoogleAccountCredentialsForUser } from "@/db/repositories/google-account.repository";

import {
  getGoogleClient,
  GoogleReauthenticationRequiredError,
} from "@/lib/google/client";

import { AppError } from "@/core/errors/app-error";

import {
  gmailSyncInProgressError,
  gmailNotConnectedError,
} from "@/core/errors/common-errors";

import {
  acquireGmailSyncLease,
  completeGmailSync,
  failGmailSync,
  renewGmailSyncLease,
  createGmailSyncRun,
  completeGmailSyncRun,
  failGmailSyncRun,
  recoverStaleGmailSyncRuns,
} from "@/db/repositories/sync.repository";

import { processEmail } from "../pipeline/processEmail";

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const DEFAULT_GMAIL_SYNC_LIMIT = 2;

function getGmailSyncLimit(): number {
  const configuredLimit = process.env.GMAIL_SYNC_MAX_MESSAGES;

  if (!configuredLimit) {
    return DEFAULT_GMAIL_SYNC_LIMIT;
  }

  const limit = Number(configuredLimit);

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new Error(
      "GMAIL_SYNC_MAX_MESSAGES must be an integer between 1 and 500",
    );
  }

  return limit;
}

function getSafeErrorCode(error: unknown): string {
  if (error instanceof AppError) {
    return error.code;
  }

  return "UNEXPECTED_ERROR";
}

function logSyncError(
  event: string,
  error: unknown,
  syncRunId?: string | null,
): void {
  console.error("[gmail-sync]", {
    event,
    errorCode: getSafeErrorCode(error),
    ...(syncRunId ? { syncRunId } : {}),
  });
}

export async function syncInbox(userId: string) {
  const account = await getGoogleAccountCredentialsForUser(userId, GMAIL_SCOPE);

  if (!account) {
    throw gmailNotConnectedError();
  }

  if (account.status === "reauth_required") {
    throw new GoogleReauthenticationRequiredError();
  }

  const lease = await acquireGmailSyncLease(account.id);

  if (!lease) {
    throw gmailSyncInProgressError();
  }

  const { state, leaseToken } = lease;

  let syncRunId: string | null = null;
  let leaseFinalizationAttempted = false;
  let runFinalizationAttempted = false;

  let discovered = 0;
  let processed = 0;
  let failed = 0;

  try {
    // Recover interrupted runs while this worker owns the mailbox lease.
    await recoverStaleGmailSyncRuns(account.id);

    // Create the new run only after recovery succeeds.
    const syncRun = await createGmailSyncRun(account.id);
    syncRunId = syncRun.id;

    const gmail = await getGoogleClient(userId, "gmail", account.id);
    const syncLimit = getGmailSyncLimit();

    // Fetch only one page. Do not follow nextPageToken during testing.
    const response = await gmail.users.messages.list({
      userId: "me",
      maxResults: syncLimit,
    });

    const messages = response.data.messages ?? [];
    discovered = messages.length;

    for (const message of messages) {
      // Renew before processing each message.
      const renewed = await renewGmailSyncLease(state.id, leaseToken);

      if (!renewed) {
        throw new Error("Gmail sync lease was lost during processing");
      }

      if (!message.id) {
        failed++;

        console.error("[gmail-sync]", {
          event: "message_missing_id",
          errorCode: "GMAIL_MESSAGE_ID_MISSING",
        });

        continue;
      }

      try {
        await processEmail(userId, account.id, message.id);
        processed++;
      } catch (error) {
        failed++;
        logSyncError("message_processing_failed", error, syncRunId);
      }
    }

    const result = {
      itemsDiscovered: discovered,
      itemsProcessed: processed,
      itemsFailed: failed,
    };

    // Partial failure: finalize the run before releasing the lease.
    if (failed > 0) {
      runFinalizationAttempted = true;

      const partialRun = await failGmailSyncRun(
        syncRunId,
        result,
        "GMAIL_SYNC_PARTIAL_FAILURE",
        "partial",
      );

      if (!partialRun) {
        throw new Error("Failed to finalize partial Gmail sync run");
      }

      leaseFinalizationAttempted = true;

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
        discovered,
        processed,
        failed,
      };
    }

    // Success: finalize the run before releasing the lease.
    runFinalizationAttempted = true;

    const completedRun = await completeGmailSyncRun(syncRunId, result);

    if (!completedRun) {
      throw new Error("Failed to finalize Gmail sync run");
    }

    leaseFinalizationAttempted = true;

    const completed = await completeGmailSync(state.id, leaseToken);

    if (!completed) {
      throw new Error("Gmail sync lease was lost before completion");
    }

    return {
      success: true,
      discovered,
      processed,
      failed,
    };
  } catch (error) {
    // Preserve the original error even if failure recording fails.
    if (!leaseFinalizationAttempted) {
      leaseFinalizationAttempted = true;

      try {
        await failGmailSync(state.id, leaseToken, "GMAIL_SYNC_FAILED");
      } catch {
        console.error("[gmail-sync]", {
          event: "lease_failure_finalization_failed",
          syncRunId,
        });
      }
    }

    if (syncRunId && !runFinalizationAttempted) {
      runFinalizationAttempted = true;

      try {
        await failGmailSyncRun(
          syncRunId,
          {
            itemsDiscovered: discovered,
            itemsProcessed: processed,
            itemsFailed: failed,
          },
          "GMAIL_SYNC_FAILED",
          "failed",
        );
      } catch {
        console.error("[gmail-sync]", {
          event: "run_failure_finalization_failed",
          syncRunId,
        });
      }
    }

    throw error;
  }
}
