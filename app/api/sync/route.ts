import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { syncInbox } from "@/core/sync/syncInbox";
import { toApiErrorResponse } from "@/core/errors/error-handler";
import { unauthenticatedError } from "@/core/errors/common-errors";

export async function POST() {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      throw unauthenticatedError();
    }

    const result = await syncInbox(session.user.id);

    return NextResponse.json(result);
  } catch (error) {
    const response = toApiErrorResponse(error);

    if (response.statusCode >= 500) {
      // Never log the raw provider error or request configuration.
      console.error("[gmail-sync] Request failed", {
        statusCode: response.statusCode,
        errorCode: response.body.error.code,
      });
    }

    return NextResponse.json(response.body, {
      status: response.statusCode,
    });
  }
}
