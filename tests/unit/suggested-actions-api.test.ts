import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/suggested-actions/route";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getPendingSuggestedActions: vi.fn(),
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

vi.mock("@/db/repositories/suggested-action.repository", () => ({
  getPendingSuggestedActions: mocks.getPendingSuggestedActions,
}));

const userId = "user-1";
const suggestionId = "123e4567-e89b-42d3-a456-426614174000";
const emailId = "323e4567-e89b-42d3-a456-426614174000";

const receivedAt = new Date("2026-12-24T09:00:00.000Z");
const createdAt = new Date("2026-12-24T10:00:00.000Z");

const suggestedAction = {
  suggestion: {
    id: suggestionId,
    userId,
    googleAccountId: "google-account-1",
    emailId,
    analysisId: "423e4567-e89b-42d3-a456-426614174000",
    suggestionIndex: 0,
    responsibilityId: null,
    type: "draft_reply",
    title: "Reply to partnership proposal",
    reason: "The sender is requesting a response.",
    proposal: {
      version: 1,
      type: "draft_reply",
      body: "Thanks for reaching out.",
    },
    status: "pending",
    pendingActionId: null,
    createdAt,
    updatedAt: createdAt,
  },
  sourceEmail: {
    id: emailId,
    subject: "Partnership proposal",
    fromAddress: {
      name: "Alex",
      email: "alex@example.com",
    },
    replyToAddresses: [],
    toAddresses: [],
    receivedAt,
    deletedAt: null,
    providerMessageId: "message-123",
  },
  sourceThread: {
    providerThreadId: "thread-123",
  },
};

describe("GET /api/suggested-actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getSession.mockResolvedValue({
      user: { id: userId },
    });

    mocks.getPendingSuggestedActions.mockResolvedValue([suggestedAction]);
  });

  it("returns 401 when the user is unauthenticated", async () => {
    mocks.getSession.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(401);

    expect(await response.json()).toEqual({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      },
    });

    expect(mocks.getPendingSuggestedActions).not.toHaveBeenCalled();
  });

  it("returns only the authenticated user's pending suggestions", async () => {
    const response = await GET();

    expect(response.status).toBe(200);

    expect(mocks.getPendingSuggestedActions).toHaveBeenCalledTimes(1);
    expect(mocks.getPendingSuggestedActions).toHaveBeenCalledWith(userId);

    const body = await response.json();

    expect(body).toEqual({
      success: true,
      suggestedActions: [
        {
          id: suggestionId,
          type: "draft_reply",
          title: "Reply to partnership proposal",
          reason: "The sender is requesting a response.",
          proposal: {
            version: 1,
            type: "draft_reply",
            body: "Thanks for reaching out.",
          },
          status: "pending",
          responsibilityId: null,
          createdAt: createdAt.toISOString(),
          sourceEmail: {
            id: emailId,
            subject: "Partnership proposal",
            fromAddress: {
              name: "Alex",
              email: "alex@example.com",
            },
            receivedAt: receivedAt.toISOString(),
          },
        },
      ],
    });
  });

  it("returns an empty array when no pending suggestions exist", async () => {
    mocks.getPendingSuggestedActions.mockResolvedValue([]);

    const response = await GET();

    expect(response.status).toBe(200);

    expect(await response.json()).toEqual({
      success: true,
      suggestedActions: [],
    });
  });

  it("does not expose internal database fields", async () => {
    const response = await GET();
    const body = await response.json();

    const result = body.suggestedActions[0];

    expect(result.userId).toBeUndefined();
    expect(result.googleAccountId).toBeUndefined();
    expect(result.analysisId).toBeUndefined();
    expect(result.pendingActionId).toBeUndefined();

    expect(result.sourceEmail.replyToAddresses).toBeUndefined();
    expect(result.sourceEmail.toAddresses).toBeUndefined();
    expect(result.sourceEmail.providerMessageId).toBeUndefined();
    expect(result.sourceEmail.deletedAt).toBeUndefined();
  });

  it("returns a safe 500 when the repository fails unexpectedly", async () => {
    mocks.getPendingSuggestedActions.mockRejectedValue(
      new Error("Database connection failed."),
    );

    const response = await GET();

    expect(response.status).toBe(500);

    expect(await response.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
      },
    });
  });
});
