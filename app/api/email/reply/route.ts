import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { getEmailForReply } from "@/db/repositories/email.repository";
import { sendReply } from "@/core/email/sendReply";
import { auth } from "@/lib/auth";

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

    const userId = session.user.id;
    const { emailId, subject, body } = await req.json();

    if (
      typeof emailId !== "string" ||
      typeof subject !== "string" ||
      !subject.trim() ||
      typeof body !== "string" ||
      !body.trim()
    ) {
      return NextResponse.json(
        { success: false, error: "Missing or invalid required fields" },
        { status: 400 },
      );
    }

    const result = await getEmailForReply(userId, emailId);

    if (!result) {
      return NextResponse.json(
        { success: false, error: "Email not found" },
        { status: 404 },
      );
    }

    const { email, providerThreadId } = result;

    const recipient =
      email.replyToAddresses?.[0]?.email || email.fromAddress.email;

    if (!recipient) {
      return NextResponse.json(
        { success: false, error: "No valid reply recipient found" },
        { status: 400 },
      );
    }

    const sentMessage = await sendReply(userId, {
      googleAccountId: email.googleAccountId,
      originalProviderMessageId: email.providerMessageId,
      providerThreadId,
      to: recipient,
      subject,
      body,
    });

    return NextResponse.json({
      success: true,
      message: "Reply sent successfully",
      data: {
        messageId: sentMessage.data.id,
        threadId: sentMessage.data.threadId,
      },
    });
  } catch (error) {
    console.error("Reply API Error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Failed to send reply",
      },
      { status: 500 },
    );
  }
}
