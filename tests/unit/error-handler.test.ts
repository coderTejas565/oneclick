import { describe, expect, it } from "vitest";

import { AppError } from "@/core/errors/app-error";
import { ERROR_CODES } from "@/core/errors/error-codes";
import { toApiErrorResponse } from "@/core/errors/error-handler";

describe("toApiErrorResponse", () => {
  it("maps AppError to a safe API response", () => {
    const error = new AppError({
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "Resource not found.",
      statusCode: 404,
    });

    expect(toApiErrorResponse(error)).toEqual({
      statusCode: 404,
      body: {
        error: {
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Resource not found.",
        },
      },
    });
  });

  it("maps unknown errors to a generic 500 response", () => {
    const error = new Error("Database connection failed");

    expect(toApiErrorResponse(error)).toEqual({
      statusCode: 500,
      body: {
        error: {
          code: ERROR_CODES.INTERNAL_SERVER_ERROR,
          message: "An unexpected error occurred.",
        },
      },
    });
  });

  it("does not expose internal error details", () => {
    const internalMessage =
      "Database password leaked: secret-database-password";

    const result = toApiErrorResponse(new Error(internalMessage));

    expect(JSON.stringify(result)).not.toContain(internalMessage);
    expect(JSON.stringify(result)).not.toContain("secret-database-password");
  });
});

it("hides messages from non-operational AppErrors", () => {
  const error = new AppError({
    code: ERROR_CODES.INTERNAL_SERVER_ERROR,
    message: "Database credentials are invalid.",
    statusCode: 500,
    isOperational: false,
  });

  expect(toApiErrorResponse(error)).toEqual({
    statusCode: 500,
    body: {
      error: {
        code: ERROR_CODES.INTERNAL_SERVER_ERROR,
        message: "An unexpected error occurred.",
      },
    },
  });
});

it("includes validation details in the API response", () => {
  const error = new AppError({
    code: ERROR_CODES.VALIDATION_ERROR,
    message: "Please correct the invalid fields.",
    statusCode: 400,
    details: [
      {
        field: "deferredUntil",
        message: "Expected a valid datetime.",
      },
    ],
  });

  const result = toApiErrorResponse(error);

  expect(result).toEqual({
    statusCode: 400,
    body: {
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Please correct the invalid fields.",
        details: [
          {
            field: "deferredUntil",
            message: "Expected a valid datetime.",
          },
        ],
      },
    },
  });
});
