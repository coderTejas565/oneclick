import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";

import {
  invalidJsonError,
  invalidRequestError,
  unauthenticatedError,
  validationError,
} from "@/core/errors/common-errors";
import { prepareSuggestedReplyRequestSchema } from "@/core/actions/schemas/send-email-reply.schema";
import { prepareSuggestedReply } from "@/db/repositories/suggested-action.repository";
import { createErrorResponse } from "@/lib/api/error-response";
import { auth } from "@/lib/auth";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(request: Request, { params }: RouteContext) {
  try {
    // 1. Authenticate the user.
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      throw unauthenticatedError();
    }

    // 2. Validate the suggested action ID.
    const { id } = await params;

    if (!z.uuid().safeParse(id).success) {
      throw invalidRequestError("Invalid suggested action ID.");
    }

    // 3. Parse JSON safely.
    let body: unknown;

    try {
      body = await request.json();
    } catch {
      throw invalidJsonError();
    }

    // 4. Validate client input.
    const validation = prepareSuggestedReplyRequestSchema.safeParse(body);

    if (!validation.success) {
      throw validationError(
        validation.error.issues.map((issue) => ({
          field: issue.path.join(".") || "body",
          message: issue.message,
        })),
      );
    }

    // 5. Prepare using trusted server-side email metadata.
    const result = await prepareSuggestedReply({
      suggestionId: id,
      userId: session.user.id,
      body: validation.data.body,
    });

    // 6. Return minimal pending-action metadata.
    return NextResponse.json(
      {
        success: true,
        pendingAction: {
          id: result.pendingAction.id,
          actionType: result.pendingAction.actionType,
          status: result.pendingAction.status,
          expiresAt: result.pendingAction.expiresAt?.toISOString() ?? null,
          createdAt: result.pendingAction.createdAt.toISOString(),
        },
      },
      {
        status: result.created ? 201 : 200,
      },
    );
  } catch (error) {
    return createErrorResponse(error);
  }
}
