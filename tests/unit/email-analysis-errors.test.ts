import { describe, expect, it } from "vitest";

import { isNonRetryableProviderError } from "@/core/ai/errors";

describe("isNonRetryableProviderError", () => {
  it.each([400, 401, 403, 404, 413, 422])(
    "classifies HTTP %i as permanent",
    (status) => {
      expect(isNonRetryableProviderError({ status })).toBe(true);
    },
  );

  it.each([408, 409, 425, 429, 500, 502, 503])(
    "does not classify HTTP %i as permanent",
    (status) => {
      expect(isNonRetryableProviderError({ status })).toBe(false);
    },
  );

  it("supports nested response status", () => {
    expect(
      isNonRetryableProviderError({
        response: { status: 400 },
      }),
    ).toBe(true);
  });

  it("supports nested causes", () => {
    expect(
      isNonRetryableProviderError({
        cause: { status: 403 },
      }),
    ).toBe(true);
  });

  it("treats unknown errors as retryable", () => {
    expect(isNonRetryableProviderError(new Error("Network unavailable"))).toBe(
      false,
    );
  });
});
