import { AppError } from "./app-error";
import { ERROR_CODES } from "./error-codes";
import type { ApiErrorResponseDto } from "./error-response.dto";

type ApiErrorResult = {
  statusCode: number;
  body: ApiErrorResponseDto;
};

export function toApiErrorResponse(error: unknown): ApiErrorResult {
  if (error instanceof AppError && error.isOperational) {
    return {
      statusCode: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details?.length ? { details: error.details } : {}),
        },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      error: {
        code: ERROR_CODES.INTERNAL_SERVER_ERROR,
        message: "An unexpected error occurred.",
      },
    },
  };
}
