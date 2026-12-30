import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/suggested-actions/[id]/route";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getSuggestedActionById: vi.fn(),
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
  getSuggestedActionById: mocks.getSuggestedActionById,
}));

const userId = "user-1";
const suggestionId = "123e4567-e89b-42d3-a456-426614174000";
const emailId = "323e4567-e89b-42d3-a456-426614174000";
const pendingActionId = "223e4567-e89b-42d3-a456-426614174000";

const receivedAt = new Date("2026-12-24T09:00:00.000Z");
const createdAt = new Date("2026-12-24T10:00:00.000Z");
const updatedAt = new Date("2026-12-24T10:30:00.000Z");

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
    pendingActionId,
    createdAt,
    updatedAt,
  },
  sourceEmail: {
    id: emailId,
    subject: "Partnership proposal",
    fromAddress: {
      name: "Alex",
      email: "alex@example.com",
    },
    replyToAddresses: [
      {
        name: "Alex",
        email: "reply@example.com",
      },
    ],
    toAddresses: [],
    receivedAt,
    deletedAt: null,
    providerMessageId: "message-123",
  },
  sourceThread: {
    providerThreadId: "thread-123",
  },
};

function createContext(id = suggestionId) {
  return {
    params: Promise.resolve({ id }),
  };
}

describe("GET /api/suggested-actions/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getSession.mockResolvedValue({
      user: { id: userId },
    });

    mocks.getSuggestedActionById.mockResolvedValue(suggestedAction);
  });

  it("returns 401 when the user is unauthenticated", async () => {
    mocks.getSession.mockResolvedValue(null);

    const response = await GET(
      new Request(`http://localhost/api/suggested-actions/${suggestionId}`),
      createContext(),
    );

    expect(response.status).toBe(401);

    expect(await response.json()).toEqual({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      },
    });

    expect(mocks.getSuggestedActionById).not.toHaveBeenCalled();
  });

  it("returns 400 when the suggestion ID is invalid", async () => {
    const response = await GET(
      new Request("http://localhost/api/suggested-actions/invalid-id"),
      createContext("invalid-id"),
    );

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Invalid suggested action ID.",
      },
    });

    expect(mocks.getSuggestedActionById).not.toHaveBeenCalled();
  });

  it("returns 404 when the suggestion does not exist", async () => {
    mocks.getSuggestedActionById.mockResolvedValue(null);

    const response = await GET(
      new Request(`http://localhost/api/suggested-actions/${suggestionId}`),
      createContext(),
    );

    expect(response.status).toBe(404);

    expect(await response.json()).toEqual({
      error: {
        code: "RESOURCE_NOT_FOUND",
        message: "Suggested action not found.",
      },
    });

    expect(mocks.getSuggestedActionById).toHaveBeenCalledWith(
      suggestionId,
      userId,
    );
  });

  it("returns the suggestion and its source metadata", async () => {
    const response = await GET(
      new Request(`http://localhost/api/suggested-actions/${suggestionId}`),
      createContext(),
    );

    expect(response.status).toBe(200);

    expect(mocks.getSuggestedActionById).toHaveBeenCalledWith(
      suggestionId,
      userId,
    );

    expect(await response.json()).toEqual({
      success: true,
      suggestedAction: {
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
        pendingActionId,
        createdAt: createdAt.toISOString(),
        updatedAt: updatedAt.toISOString(),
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
    });
  });

  it("does not expose internal database fields or unnecessary email metadata", async () => {
    const response = await GET(
      new Request(`http://localhost/api/suggested-actions/${suggestionId}`),
      createContext(),
    );

    const body = await response.json();
    const result = body.suggestedAction;

    expect(result.userId).toBeUndefined();
    expect(result.googleAccountId).toBeUndefined();
    expect(result.emailId).toBeUndefined();
    expect(result.analysisId).toBeUndefined();
    expect(result.suggestionIndex).toBeUndefined();

    expect(result.sourceEmail.replyToAddresses).toBeUndefined();
    expect(result.sourceEmail.toAddresses).toBeUndefined();
    expect(result.sourceEmail.providerMessageId).toBeUndefined();
    expect(result.sourceEmail.deletedAt).toBeUndefined();

    expect(result.sourceThread).toBeUndefined();
  });

  it("returns a safe 500 when the repository fails unexpectedly", async () => {
    mocks.getSuggestedActionById.mockRejectedValue(
      new Error("Database connection failed."),
    );

    const response = await GET(
      new Request(`http://localhost/api/suggested-actions/${suggestionId}`),
      createContext(),
    );

    expect(response.status).toBe(500);

    expect(await response.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
      },
    });
  });
});
