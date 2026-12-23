import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),

  getActionableResponsibilities: vi.fn(),
  getResponsibilitiesByStatus: vi.fn(),

  completeResponsibility: vi.fn(),
  dismissResponsibility: vi.fn(),
  deferResponsibility: vi.fn(),
  restoreResponsibility: vi.fn(),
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

vi.mock("@/db/repositories/responsibility.repository", () => ({
  getActionableResponsibilities: mocks.getActionableResponsibilities,
  getResponsibilitiesByStatus: mocks.getResponsibilitiesByStatus,

  completeResponsibility: mocks.completeResponsibility,
  dismissResponsibility: mocks.dismissResponsibility,
  deferResponsibility: mocks.deferResponsibility,
  restoreResponsibility: mocks.restoreResponsibility,
}));

import { GET } from "@/app/api/responsibilities/route";
import { PATCH } from "@/app/api/responsibilities/[id]/route";

const userId = "user-1";
const responsibilityId = "123e4567-e89b-42d3-a456-426614174000";

const now = new Date("2026-12-12T10:00:00.000Z");

const responsibility = {
  id: responsibilityId,
  userId,
  googleAccountId: "google-account-1",
  emailId: "email-1",
  originAnalysisId: null,
  lastSeenAnalysisId: null,
  title: "Review project proposal",
  description: "Review the proposal and share feedback.",
  ownerType: "user",
  ownerName: null,
  priority: "high",
  status: "open",
  deadlineAt: null,
  deadlineText: null,
  deadlineType: "none",
  deferredUntil: null,
  completedAt: null,
  dismissedAt: null,
  isUserEdited: false,
  sourceSubject: "Project proposal",
  sourceSender: "sender@example.com",
  sourceReceivedAt: now,
  createdAt: now,
  updatedAt: now,
};

const sourceEmail = {
  id: "email-1",
  subject: "Project proposal",
  fromAddress: {
    name: "Sender",
    email: "sender@example.com",
  },
  receivedAt: now,
};

function createGetRequest(status?: string) {
  const url = new URL("http://localhost/api/responsibilities");

  if (status) {
    url.searchParams.set("status", status);
  }

  return new Request(url);
}

function createPatchRequest(body: unknown, id = responsibilityId) {
  return new Request(`http://localhost/api/responsibilities/${id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

describe("Responsibilities API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getSession.mockResolvedValue({
      user: { id: userId },
    });

    mocks.getActionableResponsibilities.mockResolvedValue([]);
    mocks.getResponsibilitiesByStatus.mockResolvedValue([]);

    mocks.completeResponsibility.mockResolvedValue(responsibility);
    mocks.dismissResponsibility.mockResolvedValue(responsibility);
    mocks.deferResponsibility.mockResolvedValue(responsibility);
    mocks.restoreResponsibility.mockResolvedValue(responsibility);
  });

  describe("GET /api/responsibilities", () => {
    it("returns 401 when the user is unauthenticated", async () => {
      mocks.getSession.mockResolvedValue(null);

      const response = await GET(createGetRequest());

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: {
          code: "UNAUTHENTICATED",
          message: "Authentication required.",
        },
      });

      expect(mocks.getActionableResponsibilities).not.toHaveBeenCalled();
      expect(mocks.getResponsibilitiesByStatus).not.toHaveBeenCalled();
    });

    it("returns actionable responsibilities for the authenticated user", async () => {
      mocks.getActionableResponsibilities.mockResolvedValue([
        {
          responsibility,
          sourceEmail,
        },
      ]);

      const response = await GET(createGetRequest());
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.responsibilities).toHaveLength(1);

      expect(body.responsibilities[0]).toMatchObject({
        id: responsibilityId,
        title: "Review project proposal",
        priority: "high",
        status: "open",
        deadlineAt: null,
        sourceEmail: {
          id: "email-1",
          subject: "Project proposal",
          receivedAt: now.toISOString(),
        },
      });

      expect(mocks.getActionableResponsibilities).toHaveBeenCalledWith(userId);
      expect(mocks.getResponsibilitiesByStatus).not.toHaveBeenCalled();
    });

    it("returns null sourceEmail when the original email is unavailable", async () => {
      mocks.getActionableResponsibilities.mockResolvedValue([
        {
          responsibility: {
            ...responsibility,
            emailId: null,
          },
          sourceEmail: null,
        },
      ]);

      const response = await GET(createGetRequest());
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.responsibilities[0].sourceEmail).toBeNull();
    });

    it("returns deferred responsibilities when status=deferred", async () => {
      const deferred = {
        ...responsibility,
        status: "deferred",
        deferredUntil: new Date("2027-01-15T10:00:00.000Z"),
      };

      mocks.getResponsibilitiesByStatus.mockResolvedValue([
        {
          responsibility: deferred,
          sourceEmail,
        },
      ]);

      const response = await GET(createGetRequest("deferred"));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.responsibilities).toHaveLength(1);
      expect(body.responsibilities[0].status).toBe("deferred");

      expect(mocks.getResponsibilitiesByStatus).toHaveBeenCalledWith(userId, [
        "deferred",
      ]);
      expect(mocks.getActionableResponsibilities).not.toHaveBeenCalled();
    });

    it("returns completed responsibilities when status=completed", async () => {
      const completed = {
        ...responsibility,
        status: "completed",
        completedAt: now,
      };

      mocks.getResponsibilitiesByStatus.mockResolvedValue([
        {
          responsibility: completed,
          sourceEmail,
        },
      ]);

      const response = await GET(createGetRequest("completed"));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.responsibilities[0].status).toBe("completed");

      expect(mocks.getResponsibilitiesByStatus).toHaveBeenCalledWith(userId, [
        "completed",
      ]);
    });

    it("returns dismissed responsibilities when status=dismissed", async () => {
      const dismissed = {
        ...responsibility,
        status: "dismissed",
        dismissedAt: now,
      };

      mocks.getResponsibilitiesByStatus.mockResolvedValue([
        {
          responsibility: dismissed,
          sourceEmail,
        },
      ]);

      const response = await GET(createGetRequest("dismissed"));
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.responsibilities[0].status).toBe("dismissed");

      expect(mocks.getResponsibilitiesByStatus).toHaveBeenCalledWith(userId, [
        "dismissed",
      ]);
    });

    it("returns 400 for an unsupported status filter", async () => {
      const response = await GET(createGetRequest("invalid"));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid responsibility status.",
        },
      });

      expect(mocks.getActionableResponsibilities).not.toHaveBeenCalled();
      expect(mocks.getResponsibilitiesByStatus).not.toHaveBeenCalled();
    });

    it("returns 500 when fetching responsibilities fails", async () => {
      mocks.getActionableResponsibilities.mockRejectedValue(
        new Error("Database unavailable"),
      );

      const response = await GET(createGetRequest());

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred.",
        },
      });
    });
  });

  describe("PATCH /api/responsibilities/[id]", () => {
    it("returns 401 when the user is unauthenticated", async () => {
      mocks.getSession.mockResolvedValue(null);

      const response = await PATCH(createPatchRequest({ action: "complete" }), {
        params: Promise.resolve({ id: responsibilityId }),
      });

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: {
          code: "UNAUTHENTICATED",
          message: "Authentication required.",
        },
      });

      expect(mocks.completeResponsibility).not.toHaveBeenCalled();
    });

    it("rejects an invalid responsibility ID", async () => {
      const response = await PATCH(
        createPatchRequest({ action: "complete" }, "invalid-id"),
        { params: Promise.resolve({ id: "invalid-id" }) },
      );

      expect(response.status).toBe(400);
      expect(mocks.completeResponsibility).not.toHaveBeenCalled();
    });

    it("completes a responsibility", async () => {
      const completed = {
        ...responsibility,
        status: "completed",
        completedAt: now,
      };

      mocks.completeResponsibility.mockResolvedValue(completed);

      const response = await PATCH(createPatchRequest({ action: "complete" }), {
        params: Promise.resolve({ id: responsibilityId }),
      });

      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.responsibility.status).toBe("completed");
      expect(body.responsibility.completedAt).toBe(now.toISOString());

      expect(mocks.completeResponsibility).toHaveBeenCalledWith(
        responsibilityId,
        userId,
      );
    });

    it("dismisses a responsibility", async () => {
      const dismissed = {
        ...responsibility,
        status: "dismissed",
        dismissedAt: now,
      };

      mocks.dismissResponsibility.mockResolvedValue(dismissed);

      const response = await PATCH(createPatchRequest({ action: "dismiss" }), {
        params: Promise.resolve({ id: responsibilityId }),
      });

      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.responsibility.status).toBe("dismissed");

      expect(mocks.dismissResponsibility).toHaveBeenCalledWith(
        responsibilityId,
        userId,
      );
    });

    it("defers a responsibility until the requested date", async () => {
      const deferredUntil = "2027-01-15T10:00:00.000Z";

      mocks.deferResponsibility.mockResolvedValue({
        ...responsibility,
        status: "deferred",
        deferredUntil: new Date(deferredUntil),
      });

      const response = await PATCH(
        createPatchRequest({
          action: "defer",
          deferredUntil,
        }),
        {
          params: Promise.resolve({ id: responsibilityId }),
        },
      );

      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.responsibility.status).toBe("deferred");

      expect(mocks.deferResponsibility).toHaveBeenCalledWith(
        responsibilityId,
        userId,
        new Date(deferredUntil),
      );
    });

    it("restores a responsibility", async () => {
      const restored = {
        ...responsibility,
        status: "open",
      };

      mocks.restoreResponsibility.mockResolvedValue(restored);

      const response = await PATCH(createPatchRequest({ action: "restore" }), {
        params: Promise.resolve({ id: responsibilityId }),
      });

      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.responsibility.status).toBe("open");

      expect(mocks.restoreResponsibility).toHaveBeenCalledWith(
        responsibilityId,
        userId,
      );
    });

    it("returns validation details for an invalid request body", async () => {
      const response = await PATCH(
        createPatchRequest({
          action: "complete",
          userId: "attacker-controlled-user",
        }),
        {
          params: Promise.resolve({ id: responsibilityId }),
        },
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

      expect(mocks.completeResponsibility).not.toHaveBeenCalled();
    });

    it("returns validation details for a past defer date", async () => {
      const response = await PATCH(
        createPatchRequest({
          action: "defer",
          deferredUntil: "2020-01-01T00:00:00.000Z",
        }),
        {
          params: Promise.resolve({ id: responsibilityId }),
        },
      );

      expect(response.status).toBe(400);

      expect(await response.json()).toMatchObject({
        error: {
          code: "VALIDATION_ERROR",
          message: "Please correct the invalid fields.",
          details: [
            {
              field: "deferredUntil",
              message: "Deferred date must be in the future.",
            },
          ],
        },
      });

      expect(mocks.deferResponsibility).not.toHaveBeenCalled();
    });

    it("returns 404 when the requested transition is not allowed", async () => {
      mocks.completeResponsibility.mockResolvedValue(null);

      const response = await PATCH(createPatchRequest({ action: "complete" }), {
        params: Promise.resolve({ id: responsibilityId }),
      });

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: {
          code: "RESOURCE_NOT_FOUND",
          message: "Responsibility not found or transition not allowed.",
        },
      });
    });
  });
});
