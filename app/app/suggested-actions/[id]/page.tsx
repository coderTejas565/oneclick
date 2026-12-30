import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { ArrowLeft, CalendarDays, Mail, Sparkles } from "lucide-react";

import { auth } from "@/lib/auth";
import { getSuggestedActionById } from "@/db/repositories/suggested-action.repository";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

import { SuggestedReplyEditor } from "@/components/suggested-reply-editor";

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default async function SuggestedActionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/login");
  }

  const { id } = await params;

  if (!z.uuid().safeParse(id).success) {
    notFound();
  }

  const result = await getSuggestedActionById(id, session.user.id);

  if (!result) {
    notFound();
  }

  const { suggestion, sourceEmail } = result;
  const { proposal } = suggestion;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/app">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Overview
          </Link>
        </Button>
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{suggestion.type.replace("_", " ")}</Badge>

          <Badge
            variant={suggestion.status === "prepared" ? "secondary" : "outline"}
          >
            {suggestion.status}
          </Badge>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {suggestion.title}
        </h1>

        <p className="max-w-3xl text-sm text-muted-foreground sm:text-base">
          {suggestion.reason}
        </p>
      </header>

      <Separator />

      <section className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="space-y-4 p-5">
            <div className="flex items-center gap-2 font-medium">
              <Mail className="h-4 w-4" />
              Original email
            </div>

            <div>
              <h2 className="font-semibold">
                {sourceEmail.subject || "No subject"}
              </h2>

              <p className="mt-1 text-xs text-muted-foreground">
                From: {sourceEmail.fromAddress.email}
              </p>

              <p className="mt-1 text-xs text-muted-foreground">
                Received: {formatDate(sourceEmail.receivedAt)}
              </p>
            </div>

            <Separator />

            <div className="max-h-[520px] overflow-y-auto whitespace-pre-wrap break-words text-sm leading-7">
              {sourceEmail.bodyText || "No email content available."}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-5 p-5">
            <div className="flex items-center gap-2 font-medium">
              <Sparkles className="h-4 w-4" />
              Suggested action
            </div>

            {proposal.type === "draft_reply" && (
              <SuggestedReplyEditor
                suggestionId={suggestion.id}
                initialBody={proposal.body}
                status={suggestion.status}
              />
            )}

            {proposal.type === "schedule_meeting" && (
              <div className="space-y-4">
                <h2 className="font-semibold">{proposal.summary}</h2>

                {proposal.description && (
                  <p className="text-sm text-muted-foreground">
                    {proposal.description}
                  </p>
                )}

                <div className="rounded-lg border p-4">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <CalendarDays className="h-4 w-4" />
                    Proposed timing
                  </div>

                  <p className="mt-2 text-sm text-muted-foreground">
                    {proposal.proposedTimeText || "No specific time mentioned."}
                  </p>

                  {proposal.location && (
                    <p className="mt-2 text-sm text-muted-foreground">
                      Location: {proposal.location}
                    </p>
                  )}
                </div>

                <p className="text-xs text-muted-foreground">
                  This is a proposal only. No calendar event has been created.
                </p>
              </div>
            )}

            {proposal.type === "review" && (
              <p className="text-sm text-muted-foreground">
                Review the original email and consider the recommendation. This
                suggestion does not contain an executable action.
              </p>
            )}
          </CardContent>
        </Card>
      </section>

      <p className="text-xs text-muted-foreground">
        OneClick suggestions are proposals. Nothing is sent or scheduled without
        your explicit approval.
      </p>
    </main>
  );
}
