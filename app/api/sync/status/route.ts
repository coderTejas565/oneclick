import { NextResponse } from "next/server";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";

import { getGoogleAccountCredentialsForUser } from "@/db/repositories/google-account.repository";

import { getGmailSyncState } from "@/db/repositories/sync.repository";

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

export async function GET() {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const account = await getGoogleAccountCredentialsForUser(
      session.user.id,
      GMAIL_SCOPE,
    );

    if (!account) {
      return NextResponse.json({
        status: "disabled",
        lastSyncedAt: null,
      });
    }

    const state = await getGmailSyncState(account.id);

    return NextResponse.json({
      status: state?.status ?? "idle",
      lastSyncedAt: state?.lastSuccessAt ?? null,
    });
  } catch (error) {
    console.error("sync status error", error);

    return NextResponse.json(
      { error: "Failed getting sync status" },
      { status: 500 },
    );
  }
}
