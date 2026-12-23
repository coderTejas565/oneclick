import { describe, expect, it } from "vitest";

import { AppError } from "@/core/errors/app-error";
import { ERROR_CODES } from "@/core/errors/error-codes";

describe("AppError", () => {
  it("creates an operational application error", () => {
    const error = new AppError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "Resource not found.",
      statusCode: 404,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("AppError");
    expect(error.code).toBe("RESOURCE_NOT_FOUND");
    expect(error.statusCode).toBe(404);
    expect(error.isOperational).toBe(true);
  });

  it("preserves the original cause", () => {
    const cause = new Error("Database connection failed");

    const error = new AppError({
      code: ERROR_CODES.INTERNAL_SERVER_ERROR,
      message: "Database operation failed.",
      statusCode: 500,
      cause,
    });

    expect(error.cause).toBe(cause);
  });

  it("rejects HTTP success status codes", () => {
    expect(
      () =>
        new AppError({
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Invalid status.",
          statusCode: 200,
        }),
    ).toThrow(RangeError);
  });

  it("rejects status codes outside the HTTP error range", () => {
    expect(
      () =>
        new AppError({
          code: ERROR_CODES.INTERNAL_SERVER_ERROR,
          message: "Invalid status.",
          statusCode: 600,
        }),
    ).toThrow(RangeError);
  });
});
