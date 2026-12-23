import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";

import {
  invalidRequestError,
  unauthenticatedError,
} from "@/core/errors/common-errors";
import { createErrorResponse } from "@/lib/api/error-response";

import {
  getActionableResponsibilities,
  getResponsibilitiesByStatus,
} from "@/db/repositories/responsibility.repository";
import { auth } from "@/lib/auth";

const statusSchema = z.enum(["deferred", "completed", "dismissed"]);

export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      throw unauthenticatedError();
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");

    let rows;

    if (status === null || status === "open") {
      rows = await getActionableResponsibilities(session.user.id);
    } else {
      const validation = statusSchema.safeParse(status);

      if (!validation.success) {
        throw invalidRequestError("Invalid responsibility status.");
      }

      rows = await getResponsibilitiesByStatus(session.user.id, [
        validation.data,
      ]);
    }

    const responsibilities = rows.map(({ responsibility, sourceEmail }) => ({
      id: responsibility.id,
      title: responsibility.title,
      description: responsibility.description,
      ownerType: responsibility.ownerType,
      ownerName: responsibility.ownerName,
      priority: responsibility.priority,
      status: responsibility.status,
      deadlineAt: responsibility.deadlineAt?.toISOString() ?? null,
      deadlineText: responsibility.deadlineText,
      deadlineType: responsibility.deadlineType,
      deferredUntil: responsibility.deferredUntil?.toISOString() ?? null,
      completedAt: responsibility.completedAt?.toISOString() ?? null,
      dismissedAt: responsibility.dismissedAt?.toISOString() ?? null,
      createdAt: responsibility.createdAt.toISOString(),
      updatedAt: responsibility.updatedAt.toISOString(),
      sourceEmail: sourceEmail
        ? {
            id: sourceEmail.id,
            subject: sourceEmail.subject,
            fromAddress: sourceEmail.fromAddress,
            receivedAt: sourceEmail.receivedAt.toISOString(),
          }
        : null,
    }));

    return NextResponse.json({
      success: true,
      responsibilities,
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
