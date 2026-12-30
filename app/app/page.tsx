import Link from "next/link";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import {
  ArrowRight,
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ListChecks,
  Mail,
  Sparkles,
  TrendingUp,
} from "lucide-react";

import { auth } from "@/lib/auth";
import { getOverviewSnapshot } from "@/db/repositories/overview.repository";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

function formatDate(date: Date) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
  }).format(date);
}

function formatDateTime(date: Date) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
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

function MetricCard({
  label,
  value,
  description,
  icon: Icon,
  href,
}: {
  label: string;
  value: number;
  description: string;
  icon: React.ElementType;
  href?: string;
}) {
  const content = (
    <Card
      className={`h-full transition-colors ${
        href ? "group hover:bg-muted/40" : ""
      }`}
    >
      <CardContent className="flex items-start justify-between gap-3 p-5">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums">
            {value}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>

        <div className="rounded-lg border bg-muted/50 p-2">
          <Icon className="h-5 w-5 text-muted-foreground" />
        </div>
      </CardContent>
    </Card>
  );

  return href ? (
    <Link href={href} className="block">
      {content}
    </Link>
  ) : (
    content
  );
}

function SectionHeader({
  title,
  description,
  href,
  linkLabel,
}: {
  title: string;
  description: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>

      {href && linkLabel && (
        <Link
          href={href}
          className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          {linkLabel}
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}
    </div>
  );
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center">
      <CheckCircle2 className="mb-3 h-8 w-8 text-muted-foreground" />
      <h3 className="font-medium">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

export default async function OverviewPage() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/login");
  }

  const snapshot = await getOverviewSnapshot(session.user.id);
  const { counts } = snapshot;

  const firstName = session.user.name?.trim().split(/\s+/)[0] || "there";

  return (
    <main className="mx-auto w-full max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-8">
      <header className="space-y-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Sparkles className="h-4 w-4" />
          Your workspace
        </div>

        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Good to see you, {firstName}.
        </h1>

        <p className="max-w-2xl text-sm text-muted-foreground sm:text-base">
          Here&apos;s what needs your attention and what&apos;s happening across
          your connected email accounts.
        </p>
      </header>

      <section aria-label="Workspace overview">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Open responsibilities"
            value={counts.openResponsibilities}
            description="Items assigned to you"
            icon={ListChecks}
            href="/app/action-required"
          />

          <MetricCard
            label="AI suggestions"
            value={counts.pendingSuggestions}
            description="Proposals awaiting review"
            icon={Sparkles}
          />

          <MetricCard
            label="Analysis failures"
            value={counts.failed}
            description="Latest analysis attempts that failed"
            icon={AlertCircle}
            href="/app/inbox"
          />

          <MetricCard
            label="Successfully analyzed"
            value={counts.succeeded}
            description="Emails with a successful latest run"
            icon={CheckCircle2}
            href="/app/inbox"
          />
        </div>
      </section>

      <section className="space-y-4">
        <SectionHeader
          title="Needs your attention"
          description="Your highest-priority open responsibilities."
          href="/app/action-required"
          linkLabel="View all"
        />

        {snapshot.openResponsibilities.length === 0 ? (
          <EmptyState
            title="You're all caught up"
            description="There are no open responsibilities assigned to you right now."
          />
        ) : (
          <div className="space-y-3">
            {snapshot.openResponsibilities.map(
              ({ responsibility, sourceEmail }) => (
                <Card key={responsibility.id}>
                  <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-2">
                      <h3 className="font-medium leading-snug">
                        {responsibility.title}
                      </h3>

                      {responsibility.description && (
                        <p className="line-clamp-2 text-sm text-muted-foreground">
                          {responsibility.description}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <CalendarDays className="h-3.5 w-3.5" />
                          {responsibility.deadlineText ||
                            (responsibility.deadlineAt
                              ? formatDate(responsibility.deadlineAt)
                              : "No deadline")}
                        </span>

                        {sourceEmail && (
                          <span className="flex min-w-0 items-center gap-1">
                            <Mail className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {sourceEmail.subject || "No subject"}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <Badge
                      variant={getPriorityVariant(responsibility.priority)}
                    >
                      {responsibility.priority}
                    </Badge>
                  </CardContent>
                </Card>
              ),
            )}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <SectionHeader
          title="AI-generated suggestions"
          description="Proposals identified from your emails. Nothing is sent or scheduled automatically."
        />

        {snapshot.pendingSuggestions.length === 0 ? (
          <EmptyState
            title="No suggestions waiting"
            description="When OneClick identifies a useful reply or meeting proposal, it will appear here."
          />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {snapshot.pendingSuggestions.map(({ suggestion, sourceEmail }) => (
              <Link
                key={suggestion.id}
                href={`/app/suggested-actions/${suggestion.id}`}
                className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Card className="h-full transition-colors group-hover:bg-muted/40">
                  <CardContent className="space-y-3 p-5">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-muted-foreground" />
                      <Badge variant="outline">
                        {suggestion.type.replace("_", " ")}
                      </Badge>
                    </div>

                    <div>
                      <h3 className="font-medium">{suggestion.title}</h3>
                      <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                        {suggestion.reason}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-3 border-t pt-3">
                      <p className="min-w-0 truncate text-xs text-muted-foreground">
                        <Mail className="mr-1 inline h-3.5 w-3.5" />
                        {sourceEmail.subject || "No subject"}
                      </p>

                      <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
                        Review
                        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <SectionHeader
          title="Recent activity"
          description="Recently received emails and their latest analysis."
          href="/app/inbox"
          linkLabel="View all emails"
        />

        {snapshot.recentEmails.length === 0 ? (
          <EmptyState
            title="No emails yet"
            description="Once emails are synced from your connected Google accounts, your recent activity will appear here."
          />
        ) : (
          <Card>
            <CardContent className="divide-y p-0">
              {snapshot.recentEmails.map(
                ({ email, latestAnalysisStatus, currentAnalysis }) => (
                  <div
                    key={email.id}
                    className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <h3 className="truncate text-sm font-medium">
                        {email.subject || "No subject"}
                      </h3>

                      <p className="text-xs text-muted-foreground">
                        {email.fromAddress?.name ||
                          email.fromAddress?.email ||
                          "Unknown sender"}
                        {" · "}
                        {formatDateTime(email.receivedAt)}
                      </p>

                      {currentAnalysis?.summary && (
                        <p className="line-clamp-2 text-sm text-muted-foreground">
                          {currentAnalysis.summary}
                        </p>
                      )}
                    </div>

                    <Badge
                      variant={
                        latestAnalysisStatus === "failed"
                          ? "destructive"
                          : "outline"
                      }
                    >
                      {latestAnalysisStatus === "succeeded"
                        ? "Analyzed"
                        : latestAnalysisStatus === "failed"
                          ? "Failed"
                          : latestAnalysisStatus === "processing"
                            ? "Processing"
                            : latestAnalysisStatus === "queued"
                              ? "Queued"
                              : "Not analyzed"}
                    </Badge>
                  </div>
                ),
              )}
            </CardContent>
          </Card>
        )}
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            Analysis health
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            The latest processing state for your emails.
          </p>
        </div>

        <Card>
          <CardContent className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
            <HealthMetric label="Queued" value={counts.queued} icon={Clock3} />
            <HealthMetric
              label="Processing"
              value={counts.processing}
              icon={TrendingUp}
            />
            <HealthMetric
              label="Failed"
              value={counts.failed}
              icon={AlertCircle}
            />
            <HealthMetric
              label="Succeeded"
              value={counts.succeeded}
              icon={CheckCircle2}
            />
          </CardContent>
        </Card>
      </section>
    </main>
  );
}

function HealthMetric({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: React.ElementType;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon className="h-4 w-4" />
        <span className="text-xs">{label}</span>
      </div>

      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
