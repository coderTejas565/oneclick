import { beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleReauthenticationRequiredError } from "@/lib/google/client";

const mocks = vi.hoisted(() => ({
  getGoogleClient: vi.fn(),
  getGoogleAccountCredentialsForUser: vi.fn(),

  GoogleReauthenticationRequiredError: class extends Error {},

  acquireGmailSyncLease: vi.fn(),
  completeGmailSync: vi.fn(),
  failGmailSync: vi.fn(),
  renewGmailSyncLease: vi.fn(),

  createGmailSyncRun: vi.fn(),
  completeGmailSyncRun: vi.fn(),
  failGmailSyncRun: vi.fn(),
  recoverStaleGmailSyncRuns: vi.fn(),

  processEmail: vi.fn(),
}));

vi.mock("@/lib/google/client", () => ({
  getGoogleClient: mocks.getGoogleClient,
  GoogleReauthenticationRequiredError:
    mocks.GoogleReauthenticationRequiredError,
}));

vi.mock("@/db/repositories/google-account.repository", () => ({
  getGoogleAccountCredentialsForUser: mocks.getGoogleAccountCredentialsForUser,
}));

vi.mock("@/db/repositories/sync.repository", () => ({
  acquireGmailSyncLease: mocks.acquireGmailSyncLease,
  completeGmailSync: mocks.completeGmailSync,
  failGmailSync: mocks.failGmailSync,
  renewGmailSyncLease: mocks.renewGmailSyncLease,

  createGmailSyncRun: mocks.createGmailSyncRun,
  completeGmailSyncRun: mocks.completeGmailSyncRun,
  failGmailSyncRun: mocks.failGmailSyncRun,
  recoverStaleGmailSyncRuns: mocks.recoverStaleGmailSyncRuns,
}));

vi.mock("@/core/pipeline/processEmail", () => ({
  processEmail: mocks.processEmail,
}));

import { syncInbox } from "@/core/sync/syncInbox";

const account = { id: "google-account-1" };

const lease = {
  state: { id: "sync-state-1" },
  leaseToken: "lease-token-1",
};

const syncRun = { id: "sync-run-1" };

const gmail = {
  users: {
    messages: {
      list: vi.fn(),
    },
  },
};

describe("syncInbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue(account);
    mocks.acquireGmailSyncLease.mockResolvedValue(lease);

    mocks.recoverStaleGmailSyncRuns.mockResolvedValue([]);

    mocks.getGoogleClient.mockResolvedValue(gmail);

    mocks.createGmailSyncRun.mockResolvedValue(syncRun);
    mocks.completeGmailSyncRun.mockResolvedValue(syncRun);
    mocks.failGmailSyncRun.mockResolvedValue(syncRun);

    mocks.renewGmailSyncLease.mockResolvedValue({
      id: lease.state.id,
    });

    mocks.completeGmailSync.mockResolvedValue({
      id: lease.state.id,
    });

    mocks.failGmailSync.mockResolvedValue({
      id: lease.state.id,
    });

    mocks.processEmail.mockResolvedValue({
      id: "saved-email-1",
    });

    gmail.users.messages.list.mockResolvedValue({
      data: {
        messages: [{ id: "message-1" }, { id: "message-2" }],
      },
    });
  });

  it("recovers stale runs before starting a new sync", async () => {
    await syncInbox("user-1");

    expect(mocks.recoverStaleGmailSyncRuns).toHaveBeenCalledWith(account.id);

    expect(
      mocks.recoverStaleGmailSyncRuns.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.createGmailSyncRun.mock.invocationCallOrder[0]);
  });

  it("processes messages and completes the sync", async () => {
    const result = await syncInbox("user-1");

    expect(result).toEqual({
      success: true,
      discovered: 2,
      processed: 2,
      failed: 0,
    });

    expect(mocks.createGmailSyncRun).toHaveBeenCalledWith(account.id);
    expect(mocks.processEmail).toHaveBeenCalledTimes(2);

    expect(mocks.completeGmailSyncRun).toHaveBeenCalledWith(syncRun.id, {
      itemsDiscovered: 2,
      itemsProcessed: 2,
      itemsFailed: 0,
    });

    expect(mocks.completeGmailSync).toHaveBeenCalledWith(
      lease.state.id,
      lease.leaseToken,
    );

    // The run must be finalized before releasing the lease.
    expect(mocks.completeGmailSyncRun.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.completeGmailSync.mock.invocationCallOrder[0],
    );

    expect(mocks.failGmailSync).not.toHaveBeenCalled();
    expect(mocks.failGmailSyncRun).not.toHaveBeenCalled();
  });

  it("counts messages without IDs as failures", async () => {
    gmail.users.messages.list.mockResolvedValue({
      data: {
        messages: [{ id: "message-1" }, {}],
      },
    });

    const result = await syncInbox("user-1");

    expect(result).toEqual({
      success: false,
      discovered: 2,
      processed: 1,
      failed: 1,
    });

    expect(mocks.processEmail).toHaveBeenCalledTimes(1);

    expect(mocks.failGmailSyncRun).toHaveBeenCalledWith(
      syncRun.id,
      {
        itemsDiscovered: 2,
        itemsProcessed: 1,
        itemsFailed: 1,
      },
      "GMAIL_SYNC_PARTIAL_FAILURE",
      "partial",
    );

    expect(mocks.failGmailSync).toHaveBeenCalledWith(
      lease.state.id,
      lease.leaseToken,
      "GMAIL_SYNC_PARTIAL_FAILURE",
    );

    expect(mocks.failGmailSyncRun.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.failGmailSync.mock.invocationCallOrder[0],
    );

    expect(mocks.completeGmailSync).not.toHaveBeenCalled();
    expect(mocks.completeGmailSyncRun).not.toHaveBeenCalled();
  });

  it("records partial failure when an individual message fails", async () => {
    mocks.processEmail
      .mockResolvedValueOnce({ id: "saved-email-1" })
      .mockRejectedValueOnce(new Error("Gmail message fetch failed"));

    const result = await syncInbox("user-1");

    expect(result).toEqual({
      success: false,
      discovered: 2,
      processed: 1,
      failed: 1,
    });

    expect(mocks.failGmailSyncRun).toHaveBeenCalledWith(
      syncRun.id,
      {
        itemsDiscovered: 2,
        itemsProcessed: 1,
        itemsFailed: 1,
      },
      "GMAIL_SYNC_PARTIAL_FAILURE",
      "partial",
    );

    expect(mocks.completeGmailSync).not.toHaveBeenCalled();
  });

  it("aborts when the sync lease is lost", async () => {
    mocks.renewGmailSyncLease.mockResolvedValueOnce(null);

    await expect(syncInbox("user-1")).rejects.toThrow(
      "Gmail sync lease was lost during processing",
    );

    expect(mocks.processEmail).not.toHaveBeenCalled();

    expect(mocks.failGmailSync).toHaveBeenCalledTimes(1);

    expect(mocks.failGmailSyncRun).toHaveBeenCalledWith(
      syncRun.id,
      {
        itemsDiscovered: 2,
        itemsProcessed: 0,
        itemsFailed: 0,
      },
      "GMAIL_SYNC_FAILED",
      "failed",
    );

    expect(mocks.completeGmailSync).not.toHaveBeenCalled();
  });

  it("preserves the original error if failure finalization throws", async () => {
    const originalError = new Error("Gmail API unavailable");

    gmail.users.messages.list.mockRejectedValue(originalError);

    mocks.failGmailSync.mockRejectedValue(
      new Error("Database connection lost"),
    );

    await expect(syncInbox("user-1")).rejects.toBe(originalError);

    expect(mocks.failGmailSync).toHaveBeenCalledTimes(1);
    expect(mocks.failGmailSyncRun).toHaveBeenCalledTimes(1);
  });

  it("does not retry failure finalization when partial failure recording returns null", async () => {
    mocks.processEmail.mockRejectedValue(
      new Error("Message processing failed"),
    );

    mocks.failGmailSync.mockResolvedValueOnce(null);

    await expect(syncInbox("user-1")).rejects.toThrow(
      "Gmail sync lease was lost before failure was recorded",
    );

    expect(mocks.failGmailSync).toHaveBeenCalledTimes(1);
    expect(mocks.failGmailSyncRun).toHaveBeenCalledTimes(1);
  });

  it("does not start a new sync when stale-run recovery fails", async () => {
    const recoveryError = new Error("Recovery database failure");

    mocks.recoverStaleGmailSyncRuns.mockRejectedValue(recoveryError);

    await expect(syncInbox("user-1")).rejects.toBe(recoveryError);

    expect(mocks.recoverStaleGmailSyncRuns).toHaveBeenCalledWith(account.id);

    expect(mocks.createGmailSyncRun).not.toHaveBeenCalled();
    expect(mocks.getGoogleClient).not.toHaveBeenCalled();
    expect(mocks.processEmail).not.toHaveBeenCalled();

    expect(mocks.failGmailSync).toHaveBeenCalledWith(
      lease.state.id,
      lease.leaseToken,
      "GMAIL_SYNC_FAILED",
    );

    expect(mocks.failGmailSyncRun).not.toHaveBeenCalled();
  });

  it("rejects accounts requiring reauthentication before acquiring a lease", async () => {
    mocks.getGoogleAccountCredentialsForUser.mockResolvedValue({
      ...account,
      status: "reauth_required",
    });

    await expect(syncInbox("user-1")).rejects.toBeInstanceOf(
      GoogleReauthenticationRequiredError,
    );

    expect(mocks.acquireGmailSyncLease).not.toHaveBeenCalled();
    expect(mocks.createGmailSyncRun).not.toHaveBeenCalled();
  });

  it("does not expose message IDs or raw errors in logs", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const sensitiveError = new Error("Sensitive provider response");

    mocks.processEmail.mockRejectedValue(sensitiveError);

    await syncInbox("user-1");

    const loggedOutput = JSON.stringify(consoleError.mock.calls);

    expect(loggedOutput).not.toContain("message-1");
    expect(loggedOutput).not.toContain("Sensitive provider response");
    expect(loggedOutput).toContain("message_processing_failed");
    expect(loggedOutput).toContain("UNEXPECTED_ERROR");

    consoleError.mockRestore();
  });
});
