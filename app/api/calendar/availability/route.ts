import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { getGoogleClient } from "@/lib/google/client";
import { getGoogleAccountCredentialsForUser } from "@/db/repositories/google-account.repository";

const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

type BusyPeriod = {
  start?: string | null;
  end?: string | null;
};

function generateSlots(busy: BusyPeriod[], date: string) {
  const slots = [];

  const startHour = 9;
  const endHour = 18;

  for (let hour = startHour; hour < endHour; hour++) {
    const slotStart = new Date(
      `${date}T${String(hour).padStart(2, "0")}:00:00+05:30`,
    );

    const slotEnd = new Date(
      `${date}T${String(hour + 1).padStart(2, "0")}:00:00+05:30`,
    );

    const conflict = busy.some((item) => {
      if (!item.start || !item.end) return false;

      const busyStart = new Date(item.start);
      const busyEnd = new Date(item.end);

      return slotStart < busyEnd && slotEnd > busyStart;
    });

    if (!conflict) {
      slots.push({
        start: `${String(hour).padStart(2, "0")}:00`,
        end: `${String(hour + 1).padStart(2, "0")}:00`,
      });
    }
  }

  return slots;
}

export async function POST(req: Request) {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const date = body.date;

    if (
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(new Date(`${date}T00:00:00Z`).getTime()) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
    ) {
      return NextResponse.json(
        { error: "Valid date required (YYYY-MM-DD)" },
        { status: 400 },
      );
    }

    const account = await getGoogleAccountCredentialsForUser(
      session.user.id,
      CALENDAR_SCOPE,
    );

    if (!account) {
      return NextResponse.json(
        {
          success: false,
          error: "CALENDAR_NOT_CONNECTED",
          message: "Connect Google Calendar before scheduling meetings.",
        },
        { status: 400 },
      );
    }

    const calendar = await getGoogleClient(
      session.user.id,
      "calendar",
      account.id,
    );

    const timeMin = new Date(`${date}T00:00:00+05:30`);
    const timeMax = new Date(timeMin);
    timeMax.setDate(timeMax.getDate() + 1);

    const availability = await calendar.freebusy.query({
      requestBody: {
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        timeZone: "Asia/Kolkata",
        items: [{ id: "primary" }],
      },
    });

    const busy = availability.data.calendars?.primary?.busy ?? [];

    return NextResponse.json({
      success: true,
      slots: generateSlots(busy, date),
    });
  } catch (error) {
    console.error("availability failed", error);

    return NextResponse.json(
      {
        success: false,
        error: "Internal server error",
      },
      { status: 500 },
    );
  }
}
