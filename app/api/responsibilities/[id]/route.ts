import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";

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
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    // 2. Validate the responsibility ID.
    const { id } = await params;

    const idSchema = z.uuid().safeParse(id);

    if (!idSchema.success) {
      return NextResponse.json(
        { success: false, error: "Invalid responsibility ID" },
        { status: 400 },
      );
    }

    // 3. Validate the request body.
    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON body" },
        { status: 400 },
      );
    }

    const validation = updateResponsibilitySchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { success: false, error: "Invalid request body" },
        { status: 400 },
      );
    }

    if (
      validation.data.action === "defer" &&
      new Date(validation.data.deferredUntil) <= new Date()
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Deferred date must be in the future",
        },
        { status: 400 },
      );
    }

    // 4. Execute the requested lifecycle operation.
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
      return NextResponse.json(
        {
          success: false,
          error: "Responsibility not found or transition not allowed",
        },
        { status: 404 },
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
    console.error("Responsibilities PATCH error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Failed to update responsibility",
      },
      { status: 500 },
    );
  }
}
