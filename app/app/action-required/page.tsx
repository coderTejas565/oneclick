import { redirect } from "next/navigation";
import { headers } from "next/headers";
import Link from "next/link";
import {
  AlertCircle,
  CalendarDays,
  Clock3,
  Mail,
  ListChecks,
} from "lucide-react";

import {
  getActionableResponsibilities,
  getResponsibilitiesByStatus,
} from "@/db/repositories/responsibility.repository";

import { auth } from "@/lib/auth";
import { ResponsibilityActions } from "@/components/responsibility-actions";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

type ResponsibilityStatus = "open" | "deferred" | "completed" | "dismissed";

const tabs: { label: string; value: ResponsibilityStatus }[] = [
  { label: "Open", value: "open" },
  { label: "Deferred", value: "deferred" },
  { label: "Completed", value: "completed" },
  { label: "Dismissed", value: "dismissed" },
];

const statusDescriptions: Record<ResponsibilityStatus, string> = {
  open: "Responsibilities that need your attention.",
  deferred: "Responsibilities you've postponed for later.",
  completed: "Responsibilities you've marked as completed.",
  dismissed: "Responsibilities you've dismissed.",
};

const emptyMessages: Record<
  ResponsibilityStatus,
  { title: string; description: string }
> = {
  open: {
    title: "You're all caught up",
    description:
      "There are no open responsibilities assigned to you right now. When OneClick identifies something that needs your attention, it will appear here.",
  },
  deferred: {
    title: "Nothing deferred",
    description:
      "You haven't postponed any responsibilities. Items you defer will appear here.",
  },
  completed: {
    title: "No completed responsibilities",
    description: "Responsibilities you mark as completed will appear here.",
  },
  dismissed: {
    title: "Nothing dismissed",
    description: "Responsibilities you dismiss will appear here.",
  },
};

function formatDeadline(deadline: Date | null, deadlineText: string | null) {
  if (deadlineText) return deadlineText;
  if (!deadline) return "No deadline";

  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(deadline);
}

function formatDate(date: Date | null) {
  if (!date) return null;

  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function getPriorityVariant(priority: string) {
  switch (priority) {
    case "urgent":
    case "high":
      return "destructive" as const;
    case "medium":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
}

export default async function ActionRequiredPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/login");
  }

  const params = await searchParams;
  const requestedStatus = Array.isArray(params.status)
    ? params.status[0]
    : params.status;

  const allowedStatuses: ResponsibilityStatus[] = [
    "open",
    "deferred",
    "completed",
    "dismissed",
  ];

  const status: ResponsibilityStatus = allowedStatuses.includes(
    requestedStatus as ResponsibilityStatus,
  )
    ? (requestedStatus as ResponsibilityStatus)
    : "open";

  const rows =
    status === "open"
      ? await getActionableResponsibilities(session.user.id)
      : await getResponsibilitiesByStatus(session.user.id, [status]);

  const emptyMessage = emptyMessages[status];

  return (
    <main className="mx-auto max-w-6xl space-y-8 p-6">
      <header>
        <div className="flex items-center gap-2">
          <ListChecks className="h-7 w-7" />
          <h1 className="text-3xl font-bold tracking-tight">Action Required</h1>
        </div>

        <p className="mt-2 text-muted-foreground">
          {statusDescriptions[status]}
        </p>
      </header>

      {/* Responsibility lifecycle filters */}
      <nav
        aria-label="Responsibility status"
        className="flex flex-wrap gap-2 border-b pb-3"
      >
        {tabs.map((tab) => (
          <Link
            key={tab.value}
            href={
              tab.value === "open"
                ? "/app/action-required"
                : `/app/action-required?status=${tab.value}`
            }
            aria-current={status === tab.value ? "page" : undefined}
            className={`rounded-md px-4 py-2 text-sm font-medium transition ${
              status === tab.value
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {rows.length} {status}{" "}
          {rows.length === 1 ? "responsibility" : "responsibilities"}
        </p>

        <Badge variant="secondary">Assigned to you</Badge>
      </div>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="mb-4 rounded-full bg-muted p-4">
              <ListChecks className="h-8 w-8 text-muted-foreground" />
            </div>

            <h2 className="text-lg font-semibold">{emptyMessage.title}</h2>

            <p className="mt-2 max-w-md text-sm text-muted-foreground">
              {emptyMessage.description}
            </p>

            {status === "open" && (
              <Link
                href="/app/inbox"
                className="mt-5 text-sm font-medium text-primary hover:underline"
              >
                Browse all emails
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map(({ responsibility, sourceEmail }) => (
            <Card key={responsibility.id}>
              <CardContent className="space-y-4 p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-2">
                    <h2 className="font-semibold leading-snug">
                      {responsibility.title}
                    </h2>

                    {responsibility.description && (
                      <p className="text-sm text-muted-foreground">
                        {responsibility.description}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Badge
                      variant={getPriorityVariant(responsibility.priority)}
                    >
                      {responsibility.priority}
                    </Badge>

                    <Badge variant="outline">{responsibility.status}</Badge>
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <CalendarDays className="h-4 w-4" />
                    {formatDeadline(
                      responsibility.deadlineAt,
                      responsibility.deadlineText,
                    )}
                  </span>

                  <span className="flex items-center gap-1.5">
                    <Clock3 className="h-4 w-4" />
                    {responsibility.deadlineType === "explicit"
                      ? "Explicit deadline"
                      : responsibility.deadlineType === "inferred"
                        ? "Inferred deadline"
                        : "No deadline set"}
                  </span>
                </div>

                {status !== "open" && (
                  <p className="text-xs text-muted-foreground">
                    {status === "deferred" &&
                      `Deferred until ${formatDate(responsibility.deferredUntil) ?? "a later date"}`}
                    {status === "completed" &&
                      `Completed ${formatDate(responsibility.completedAt) ?? ""}`}
                    {status === "dismissed" &&
                      `Dismissed ${formatDate(responsibility.dismissedAt) ?? ""}`}
                  </p>
                )}

                {sourceEmail && (
                  <div className="flex items-start gap-2 border-t pt-3 text-sm">
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />

                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {sourceEmail.subject || "No subject"}
                      </p>

                      <p className="text-xs text-muted-foreground">
                        {sourceEmail.fromAddress?.name ||
                          sourceEmail.fromAddress?.email ||
                          "Unknown sender"}
                        {" · "}
                        {new Intl.DateTimeFormat("en-IN", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }).format(sourceEmail.receivedAt)}
                      </p>
                    </div>
                  </div>
                )}

                {!sourceEmail && (
                  <div className="flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
                    <AlertCircle className="h-4 w-4" />
                    Original email is no longer available.
                  </div>
                )}

                {/* Existing actions currently support open responsibilities only. */}
                {responsibility.status !== "superseded" && (
                  <ResponsibilityActions
                    responsibilityId={responsibility.id}
                    status={responsibility.status}
                  />
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </main>
  );
}
