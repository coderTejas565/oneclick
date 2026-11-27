import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { getEmailById } from "@/db/repositories/email.repository";
import { extractMeeting } from "@/core/calendar/extractMeeting";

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

    let body: { emailId?: unknown };

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid request body" },
        { status: 400 },
      );
    }

    const { emailId } = body;

    if (typeof emailId !== "string" || !emailId.trim()) {
      return NextResponse.json(
        { success: false, error: "emailId is required" },
        { status: 400 },
      );
    }

    const result = await getEmailById(session.user.id, emailId);

    if (!result) {
      return NextResponse.json(
        { success: false, error: "Email not found" },
        { status: 404 },
      );
    }

    const meeting = await extractMeeting({
      subject: result.email.subject,
      body: result.email.bodyText,
    });

    return NextResponse.json({
      success: true,
      meeting,
    });
  } catch (error) {
    console.error("Calendar extraction failed:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Failed to extract meeting",
      },
      { status: 500 },
    );
  }
}
