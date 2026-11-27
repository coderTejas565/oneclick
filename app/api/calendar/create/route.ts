import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { createCalendarEvent } from "@/core/calendar/createEvent";

export async function POST(req: Request) {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const body = await req.json();

    const { title, start, end } = body;

    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof start !== "string" ||
      typeof end !== "string"
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid event details" },
        { status: 400 },
      );
    }

    const startDate = new Date(start);
    const endDate = new Date(end);

    if (
      !Number.isFinite(startDate.getTime()) ||
      !Number.isFinite(endDate.getTime()) ||
      endDate <= startDate
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid event date or time range" },
        { status: 400 },
      );
    }

    const event = await createCalendarEvent(session.user.id, {
      title: title.trim(),
      start: startDate.toISOString(),
      end: endDate.toISOString(),
    });

    return NextResponse.json({
      success: true,
      event: event.data,
    });
  } catch (error) {
    console.error("Calendar event creation failed:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Failed to create calendar event",
      },
      { status: 500 },
    );
  }
}
