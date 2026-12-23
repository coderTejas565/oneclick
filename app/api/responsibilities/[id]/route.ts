import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";

import { createErrorResponse } from "@/lib/api/error-response";
import {
  invalidJsonError,
  invalidRequestError,
  unauthenticatedError,
  resourceNotFoundError,
  validationError,
} from "@/core/errors/common-errors";

import {
  completeResponsibility,
  deferResponsibility,
  dismissResponsibility,
  restoreResponsibility,
} from "@/db/repositories/responsibility.repository";
import { auth } from "@/lib/auth";

const updateResponsibilitySchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("complete"),
    })
    .strict(),

  z
    .object({
      action: z.literal("dismiss"),
    })
    .strict(),

  z
    .object({
      action: z.literal("restore"),
    })
    .strict(),

  z
    .object({
      action: z.literal("defer"),
      deferredUntil: z.iso.datetime(),
    })
    .strict(),
]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    // 1. Authenticate the user.
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      throw unauthenticatedError();
    }

    // 2. Validate the responsibility ID.
    const { id } = await params;

    const idSchema = z.uuid().safeParse(id);

    if (!idSchema.success) {
      throw invalidRequestError("Invalid responsibility ID.");
    }

    // 3. Parse and validate the request body.
    let body: unknown;

    try {
      body = await request.json();
    } catch {
      throw invalidJsonError();
    }

    const validation = updateResponsibilitySchema.safeParse(body);

    if (!validation.success) {
      throw validationError(
        validation.error.issues.map((issue) => ({
          field: issue.path.join(".") || "body",
          message: issue.message,
        })),
      );
    }

    // 4. Validate business rules.
    if (
      validation.data.action === "defer" &&
      new Date(validation.data.deferredUntil) <= new Date()
    ) {
      throw validationError([
        {
          field: "deferredUntil",
          message: "Deferred date must be in the future.",
        },
      ]);
    }

    // 5. Execute the requested lifecycle operation.
    const { action } = validation.data;
    const userId = session.user.id;

    let updated;

    switch (action) {
      case "complete":
        updated = await completeResponsibility(id, userId);
        break;

      case "dismiss":
        updated = await dismissResponsibility(id, userId);
        break;

      case "defer":
        updated = await deferResponsibility(
          id,
          userId,
          new Date(validation.data.deferredUntil),
        );
        break;

      case "restore":
        updated = await restoreResponsibility(id, userId);
        break;
    }

    if (!updated) {
      throw resourceNotFoundError(
        "Responsibility not found or transition not allowed.",
      );
    }

    return NextResponse.json({
      success: true,
      responsibility: {
        id: updated.id,
        title: updated.title,
        status: updated.status,
        completedAt: updated.completedAt?.toISOString() ?? null,
        dismissedAt: updated.dismissedAt?.toISOString() ?? null,
        deferredUntil: updated.deferredUntil?.toISOString() ?? null,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
