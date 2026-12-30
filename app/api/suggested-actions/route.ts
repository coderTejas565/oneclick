import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { unauthenticatedError } from "@/core/errors/common-errors";
import { getPendingSuggestedActions } from "@/db/repositories/suggested-action.repository";
import { createErrorResponse } from "@/lib/api/error-response";
import { auth } from "@/lib/auth";

export async function GET() {
  try {
    // 1. Authenticate the user.
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      throw unauthenticatedError();
    }

    // 2. Fetch only this user's pending suggestions.
    const results = await getPendingSuggestedActions(session.user.id);

    // 3. Map database records to the API response DTO.
    const suggestedActions = results.map(({ suggestion, sourceEmail }) => ({
      id: suggestion.id,
      type: suggestion.type,
      title: suggestion.title,
      reason: suggestion.reason,
      proposal: suggestion.proposal,
      status: suggestion.status,
      responsibilityId: suggestion.responsibilityId,
      createdAt: suggestion.createdAt.toISOString(),
      sourceEmail: {
        id: sourceEmail.id,
        subject: sourceEmail.subject,
        fromAddress: sourceEmail.fromAddress,
        receivedAt: sourceEmail.receivedAt.toISOString(),
      },
    }));

    return NextResponse.json({
      success: true,
      suggestedActions,
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
