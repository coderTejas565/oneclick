import { NextResponse } from "next/server";

import { getInboxEmails } from "@/db/repositories/email.repository";

import { auth } from "@/lib/auth";
import { headers } from "next/headers";

export async function GET() {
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

    const rows = await getInboxEmails(session.user.id);

    const emails = rows.map(({ email, analysis }) => {
      const fromAddress = email.fromAddress;

      const from = fromAddress.name
        ? `${fromAddress.name} <${fromAddress.email}>`
        : fromAddress.email;

      const summary =
        analysis?.summary ||
        email.snippet ||
        email.bodyText?.slice(0, 180) ||
        "No preview available";

      return {
        id: email.id,
        subject: email.subject || "(No subject)",
        from,
        summary,
        category: analysis?.category ?? "Other",
        priority: analysis?.priority ?? "low",
        actionRequired: false,
        analysisStatus: analysis?.status ?? "queued",
        receivedAt: email.receivedAt.toISOString(),
      };
    });

    const sorted = (items: typeof emails) =>
      [...items].sort(
        (a, b) =>
          new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime(),
      );

    const highPriority = emails.filter(
      (email) => email.priority === "high" || email.priority === "urgent",
    );

    const newsletter = emails.filter(
      (email) => email.category === "Newsletter",
    );

    const others = emails.filter(
      (email) => !highPriority.includes(email) && !newsletter.includes(email),
    );

    return NextResponse.json({
      success: true,
      emails: sorted(emails),

      // These belong to the future responsibility/action workflow.
      actionRequired: [],
      replied: [],

      highPriority: sorted(highPriority),
      newsletter: sorted(newsletter),
      others: sorted(others),
    });
  } catch (error) {
    console.error("Inbox error:", error);

    return NextResponse.json(
      {
        success: false,
        error: "Failed to fetch inbox",
      },
      { status: 500 },
    );
  }
}
