import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  oauth2Client: {
    transporter: {
      interceptors: {
        request: {
          add: vi.fn(),
        },
      },
    },
  },
  OAuth2: vi.fn(),
}));

vi.mock("googleapis", () => ({
  google: {
    auth: {
      OAuth2: mocks.OAuth2,
    },
  },
}));

describe("Google OAuth configuration", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    process.env.GOOGLE_REDIRECT_URI = "http://localhost:3000/callback";

    mocks.OAuth2.mockImplementation(function () {
      return mocks.oauth2Client;
    });
  });

  it("disables retries and sets a timeout for token refresh requests", async () => {
    const { createGoogleTokenRefreshClient } =
      await import("@/lib/google/oauth");

    const client = createGoogleTokenRefreshClient();

    expect(client).toBe(mocks.oauth2Client);
    expect(mocks.OAuth2).toHaveBeenCalledOnce();

    const interceptor =
      mocks.oauth2Client.transporter.interceptors.request.add.mock
        .calls[0]?.[0];

    expect(interceptor).toBeDefined();

    const config = {
      url: "https://oauth2.googleapis.com/token",
      timeout: undefined,
      retryConfig: {
        retry: 3,
        httpMethodsToRetry: ["POST"],
      },
    };

    const result = await interceptor.resolved(config);

    expect(result.timeout).toBe(10_000);
    expect(result.retryConfig).toEqual({
      retry: 0,
      httpMethodsToRetry: ["POST"],
    });
  });

  it("does not modify non-token requests", async () => {
    const { createGoogleTokenRefreshClient } =
      await import("@/lib/google/oauth");

    createGoogleTokenRefreshClient();

    const interceptor =
      mocks.oauth2Client.transporter.interceptors.request.add.mock
        .calls[0]?.[0];

    const config = {
      url: "https://gmail.googleapis.com/gmail/v1/users/me/messages",
      timeout: undefined,
      retryConfig: {
        retry: 3,
      },
    };

    const result = await interceptor.resolved(config);

    expect(result.timeout).toBeUndefined();
    expect(result.retryConfig.retry).toBe(3);
  });
});
