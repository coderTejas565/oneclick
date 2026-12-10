export type EmailAnalysisErrorCode =
  | "EMPTY_RESPONSE"
  | "INVALID_JSON"
  | "INVALID_RESPONSE";

export class EmailAnalysisError extends Error {
  constructor(
    public readonly code: EmailAnalysisErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "EmailAnalysisError";
  }
}

/**
 * Extract an HTTP status from Google Gen AI SDK errors.
 * Supports common SDK shapes and nested causes.
 */
function getHttpStatus(error: unknown): number | undefined {
  const visited = new Set<object>();
  let current: unknown = error;

  while (
    typeof current === "object" &&
    current !== null &&
    !visited.has(current)
  ) {
    visited.add(current);

    const record = current as Record<string, unknown>;

    for (const key of ["status", "statusCode"]) {
      const value = record[key];

      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 100 &&
        value <= 599
      ) {
        return value;
      }
    }

    const response = record.response;

    if (typeof response === "object" && response !== null) {
      const responseStatus = (response as Record<string, unknown>).status;

      if (
        typeof responseStatus === "number" &&
        Number.isInteger(responseStatus) &&
        responseStatus >= 100 &&
        responseStatus <= 599
      ) {
        return responseStatus;
      }
    }

    current = record.cause;
  }

  return undefined;
}

/**
 * Permanent client-side provider errors should not consume retries.
 *
 * Transient exceptions:
 * 408 - Request timeout
 * 409 - Conflict
 * 425 - Too early
 * 429 - Rate limited
 */
export function isNonRetryableProviderError(error: unknown): boolean {
  const status = getHttpStatus(error);

  if (status === undefined) {
    return false;
  }

  if (status < 400 || status >= 500) {
    return false;
  }

  const retryableStatuses = new Set([408, 409, 425, 429]);

  return !retryableStatuses.has(status);
}
