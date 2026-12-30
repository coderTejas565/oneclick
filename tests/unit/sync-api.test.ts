import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  syncInbox: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: mocks.getSession,
    },
  },
}));

vi.mock("@/core/sync/syncInbox", () => ({
  syncInbox: mocks.syncInbox,
}));

import { POST } from "@/app/api/sync/route";
import {
  GoogleCredentialRefreshError,
  GoogleReauthenticationRequiredError,
} from "@/lib/google/client";

describe("POST /api/sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getSession.mockResolvedValue({
      user: { id: "user-1" },
    });

    mocks.syncInbox.mockResolvedValue({
      success: true,
      discovered: 2,
      processed: 2,
      failed: 0,
    });
  });

  it("returns 401 when the user is unauthenticated", async () => {
    mocks.getSession.mockResolvedValue(null);

    const response = await POST();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      },
    });

    expect(mocks.syncInbox).not.toHaveBeenCalled();
  });

  it("returns 409 when Google reauthentication is required", async () => {
    mocks.syncInbox.mockRejectedValue(
      new GoogleReauthenticationRequiredError(),
    );

    const response = await POST();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: "GOOGLE_REAUTHENTICATION_REQUIRED",
        message: "Your Google account needs to be reconnected.",
      },
    });
  });

  it("returns 503 when Google credential refresh is unavailable", async () => {
    mocks.syncInbox.mockRejectedValue(new GoogleCredentialRefreshError());

    const response = await POST();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: {
        code: "GOOGLE_SERVICE_UNAVAILABLE",
        message:
          "Google authentication is temporarily unavailable. Please try again.",
      },
    });
  });

  it("returns a safe 500 for unexpected errors", async () => {
    const sensitiveError = new Error(
      "Sensitive Google token endpoint response.",
    );

    mocks.syncInbox.mockRejectedValue(sensitiveError);

    const response = await POST();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
      },
    });

    expect(JSON.stringify(body)).not.toContain(
      "Sensitive Google token endpoint response.",
    );
  });

  it("returns the sync result when synchronization succeeds", async () => {
    const response = await POST();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      discovered: 2,
      processed: 2,
      failed: 0,
    });

    expect(mocks.syncInbox).toHaveBeenCalledWith("user-1");
  });
});
