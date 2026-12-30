import { AppError } from "./app-error";
import { ERROR_CODES } from "./error-codes";
import type { ApiErrorDetailDto } from "./error-response.dto";

export function unauthenticatedError() {
  return new AppError({
    code: ERROR_CODES.UNAUTHENTICATED,
    message: "Authentication required.",
    statusCode: 401,
  });
}

export function invalidRequestError(message: string) {
  return new AppError({
    code: ERROR_CODES.INVALID_REQUEST,
    message,
    statusCode: 400,
  });
}

export function invalidJsonError() {
  return new AppError({
    code: ERROR_CODES.INVALID_JSON,
    message: "Request body must contain valid JSON.",
    statusCode: 400,
  });
}

export function resourceNotFoundError(message: string) {
  return new AppError({
    code: ERROR_CODES.RESOURCE_NOT_FOUND,
    message,
    statusCode: 404,
  });
}

export function validationError(details: ApiErrorDetailDto[]) {
  return new AppError({
    code: ERROR_CODES.VALIDATION_ERROR,
    message: "Please correct the invalid fields.",
    statusCode: 400,
    details,
  });
}

export function resourceConflictError(message: string) {
  return new AppError({
    code: ERROR_CODES.RESOURCE_CONFLICT,
    message,
    statusCode: 409,
  });
}

export function gmailNotConnectedError() {
  return new AppError({
    code: ERROR_CODES.GMAIL_NOT_CONNECTED,
    message: "Connect a Google account with Gmail access to sync your inbox.",
    statusCode: 409,
  });
}

export function gmailSyncInProgressError() {
  return new AppError({
    code: ERROR_CODES.GMAIL_SYNC_IN_PROGRESS,
    message: "A Gmail synchronization is already in progress.",
    statusCode: 409,
  });
}
