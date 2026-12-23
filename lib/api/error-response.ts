import { NextResponse } from "next/server";

import { toApiErrorResponse } from "@/core/errors/error-handler";

export function createErrorResponse(error: unknown) {
  const result = toApiErrorResponse(error);

  if (result.statusCode >= 500) {
    console.error("[API Error]", error);
  }

  return NextResponse.json(result.body, {
    status: result.statusCode,
  });
}
