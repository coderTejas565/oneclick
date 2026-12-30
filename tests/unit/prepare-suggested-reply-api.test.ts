import { beforeEach, describe, expect, it, vi } from "vitest";

import { resourceNotFoundError } from "@/core/errors/common-errors";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  prepareSuggestedReply: vi.fn(),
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
  prepareSuggestedReply: mocks.prepareSuggestedReply,
}));

import { POST } from "@/app/api/suggested-actions/[id]/prepare-reply/route";

const userId = "user-1";
const suggestionId = "123e4567-e89b-42d3-a456-426614174000";
const pendingActionId = "223e4567-e89b-42d3-a456-426614174000";

const pendingAction = {
  id: pendingActionId,
  userId,
  googleAccountId: "google-account-1",
  responsibilityId: null,
  actionType: "send_email_reply",
  source: "ai",
  status: "pending_approval",
  payload: {
    version: 1,
    to: {
      name: "Alex",
      email: "alex@example.com",
    },
    subject: "Partnership proposal",
    body: "Thanks for reaching out.",
    providerThreadId: "thread-123",
    providerMessageId: "message-123",
  },
  originalPayload: {
    version: 1,
    to: {
      name: "Alex",
      email: "alex@example.com",
    },
    subject: "Partnership proposal",
    body: "Original AI draft.",
    providerThreadId: "thread-123",
    providerMessageId: "message-123",
  },
  payloadVersion: 1,
  idempotencyKey: "suggested-reply:test",
  expiresAt: null,
  approvedAt: null,
  rejectedAt: null,
  createdAt: new Date("2026-12-24T10:00:00.000Z"),
  updatedAt: new Date("2026-12-24T10:00:00.000Z"),
};

function createRequest(body: unknown, id = suggestionId) {
  return new Request(
    `http://localhost/api/suggested-actions/${id}/prepare-reply`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

function createInvalidJsonRequest(id = suggestionId) {
  return new Request(
    `http://localhost/api/suggested-actions/${id}/prepare-reply`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: "{ invalid json",
    },
  );
}

function createContext(id = suggestionId) {
  return {
    params: Promise.resolve({ id }),
  };
}

describe("POST /api/suggested-actions/[id]/prepare-reply", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getSession.mockResolvedValue({
      user: { id: userId },
    });

    mocks.prepareSuggestedReply.mockResolvedValue({
      pendingAction,
      created: true,
    });
  });

  it("returns 401 when the user is unauthenticated", async () => {
    mocks.getSession.mockResolvedValue(null);

    const response = await POST(
      createRequest({ body: "Thanks for reaching out." }),
      createContext(),
    );

    expect(response.status).toBe(401);

    expect(await response.json()).toEqual({
      error: {
        code: "UNAUTHENTICATED",
        message: "Authentication required.",
      },
    });

    expect(mocks.prepareSuggestedReply).not.toHaveBeenCalled();
  });

  it("returns 400 when the suggestion ID is invalid", async () => {
    const response = await POST(
      createRequest({ body: "Thanks for reaching out." }, "invalid-id"),
      createContext("invalid-id"),
    );

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Invalid suggested action ID.",
      },
    });

    expect(mocks.prepareSuggestedReply).not.toHaveBeenCalled();
  });

  it("returns 400 when the request contains invalid JSON", async () => {
    const response = await POST(createInvalidJsonRequest(), createContext());

    expect(response.status).toBe(400);

    expect(await response.json()).toEqual({
      error: {
        code: "INVALID_JSON",
        message: "Request body must contain valid JSON.",
      },
    });

    expect(mocks.prepareSuggestedReply).not.toHaveBeenCalled();
  });

  it("returns validation details when the reply body is invalid", async () => {
    const response = await POST(
      createRequest({ body: "   " }),
      createContext(),
    );

    expect(response.status).toBe(400);

    expect(await response.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
        message: "Please correct the invalid fields.",
        details: [
          {
            field: "body",
            message: expect.any(String),
          },
        ],
      },
    });

    expect(mocks.prepareSuggestedReply).not.toHaveBeenCalled();
  });

  it("rejects unexpected client-controlled properties", async () => {
    const response = await POST(
      createRequest({
        body: "Thanks for reaching out.",
        to: "attacker@example.com",
        userId: "another-user",
      }),
      createContext(),
    );

    expect(response.status).toBe(400);

    expect(await response.json()).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
      },
    });

    expect(mocks.prepareSuggestedReply).not.toHaveBeenCalled();
  });

  it("creates a pending action and returns 201 without exposing its payload", async () => {
    const response = await POST(
      createRequest({ body: "Thanks for reaching out." }),
      createContext(),
    );

    const body = await response.json();

    expect(response.status).toBe(201);

    expect(body).toEqual({
      success: true,
      pendingAction: {
        id: pendingActionId,
        actionType: "send_email_reply",
        status: "pending_approval",
        expiresAt: null,
        createdAt: "2026-12-24T10:00:00.000Z",
      },
    });

    expect(mocks.prepareSuggestedReply).toHaveBeenCalledWith({
      suggestionId,
      userId,
      body: "Thanks for reaching out.",
    });

    expect(body.pendingAction.payload).toBeUndefined();
    expect(body.pendingAction.originalPayload).toBeUndefined();
    expect(body.pendingAction.idempotencyKey).toBeUndefined();
    expect(body.pendingAction.userId).toBeUndefined();
  });

  it("returns 200 when an identical preparation is retried", async () => {
    mocks.prepareSuggestedReply.mockResolvedValue({
      pendingAction,
      created: false,
    });

    const response = await POST(
      createRequest({ body: "Thanks for reaching out." }),
      createContext(),
    );

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.pendingAction.id).toBe(pendingActionId);
    expect(body.pendingAction.status).toBe("pending_approval");
    expect(body.pendingAction.payload).toBeUndefined();

    expect(mocks.prepareSuggestedReply).toHaveBeenCalledTimes(1);
  });

  it("returns a safe 404 when the suggestion does not exist", async () => {
    mocks.prepareSuggestedReply.mockRejectedValue(
      resourceNotFoundError("Suggested action not found."),
    );

    const response = await POST(
      createRequest({ body: "Thanks for reaching out." }),
      createContext(),
    );

    expect(response.status).toBe(404);

    expect(await response.json()).toEqual({
      error: {
        code: "RESOURCE_NOT_FOUND",
        message: "Suggested action not found.",
      },
    });
  });

  it("returns a safe 500 when an unexpected repository error occurs", async () => {
    mocks.prepareSuggestedReply.mockRejectedValue(
      new Error("Database connection failed."),
    );

    const response = await POST(
      createRequest({ body: "Thanks for reaching out." }),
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
