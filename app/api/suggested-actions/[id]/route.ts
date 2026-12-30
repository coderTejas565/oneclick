import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";

import {
  invalidRequestError,
  resourceNotFoundError,
  unauthenticatedError,
} from "@/core/errors/common-errors";
import { getSuggestedActionById } from "@/db/repositories/suggested-action.repository";
import { createErrorResponse } from "@/lib/api/error-response";
import { auth } from "@/lib/auth";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    // 1. Authenticate the user.
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      throw unauthenticatedError();
    }

    // 2. Validate the suggestion ID.
    const { id } = await params;

    if (!z.uuid().safeParse(id).success) {
      throw invalidRequestError("Invalid suggested action ID.");
    }

    // 3. Fetch the suggestion scoped to the authenticated user.
    const result = await getSuggestedActionById(id, session.user.id);

    if (!result) {
      throw resourceNotFoundError("Suggested action not found.");
    }

    const { suggestion, sourceEmail } = result;

    // 4. Map database records to the API response DTO.
    return NextResponse.json({
      success: true,
      suggestedAction: {
        id: suggestion.id,
        type: suggestion.type,
        title: suggestion.title,
        reason: suggestion.reason,
        proposal: suggestion.proposal,
        status: suggestion.status,
        responsibilityId: suggestion.responsibilityId,
        pendingActionId: suggestion.pendingActionId,
        createdAt: suggestion.createdAt.toISOString(),
        updatedAt: suggestion.updatedAt.toISOString(),
        sourceEmail: {
          id: sourceEmail.id,
          subject: sourceEmail.subject,
          fromAddress: sourceEmail.fromAddress,
          receivedAt: sourceEmail.receivedAt.toISOString(),
          bodyText: sourceEmail.bodyText,
        },
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
