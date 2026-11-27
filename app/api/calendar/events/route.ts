import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { getGoogleClient } from "@/lib/google/client";

export async function GET() {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const calendar = await getGoogleClient(session.user.id, "calendar");

    const now = new Date();
    const next30Days = new Date(now);
    next30Days.setDate(next30Days.getDate() + 30);

    const response = await calendar.events.list({
      calendarId: "primary",
      timeMin: now.toISOString(),
      timeMax: next30Days.toISOString(),
      singleEvents: true,
      orderBy: "startTime",
    });

    return NextResponse.json({
      success: true,
      events: response.data,
    });
  } catch (error) {
    console.error("calendar events error", error);

    return NextResponse.json(
      {
        success: false,
        error: "Failed fetching events",
      },
      { status: 500 },
    );
  }
}
