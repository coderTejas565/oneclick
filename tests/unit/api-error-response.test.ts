import { AppError } from "@/core/errors/app-error";
import { ERROR_CODES } from "@/core/errors/error-codes";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createErrorResponse } from "@/lib/api/error-response";

describe("createErrorResponse", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs unexpected errors without exposing details to the client", async () => {
    const internalMessage = "Database password: secret-password";
    const internalError = new Error(internalMessage);

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const response = createErrorResponse(internalError);
    const body = await response.json();

    expect(response.status).toBe(500);

    expect(body).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
      },
    });

    expect(consoleError).toHaveBeenCalledWith("[API Error]", internalError);

    expect(JSON.stringify(body)).not.toContain(internalMessage);
    expect(JSON.stringify(body)).not.toContain("secret-password");
  });

  it("does not log expected client errors", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
   

    // Use a real operational AppError in this test.
    const response = createErrorResponse(
      new AppError({
        code: ERROR_CODES.RESOURCE_NOT_FOUND,
        message: "Resource not found.",
        statusCode: 404,
      }),
    );

    expect(response.status).toBe(404);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
