import Link from "next/link";
import { CalendarDays, Check, Mail, Plus, RefreshCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";

interface GoogleAccount {
  id: string;
  email: string;
  displayName: string | null;
  status: "connected" | "disconnected" | "reauth_required";
  grantedScopes: string[];
}

interface ConnectedAccountsSectionProps {
  accounts: GoogleAccount[];
}

const GOOGLE_SCOPES = {
  gmail: "https://www.googleapis.com/auth/gmail.modify",
  calendar: "https://www.googleapis.com/auth/calendar.events",
};

function AccountStatus({ status }: { status: GoogleAccount["status"] }) {
  if (status === "connected") {
    return (
      <Badge variant="secondary">
        <Check data-icon="inline-start" />
        Connected
      </Badge>
    );
  }

  if (status === "reauth_required") {
    return <Badge variant="outline">Reauthorization required</Badge>;
  }

  return <Badge variant="outline">Disconnected</Badge>;
}

export function ConnectedAccountsSection({
  accounts,
}: ConnectedAccountsSectionProps) {
  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">
            Connected accounts
          </h2>
          <p className="text-sm text-muted-foreground">
            Manage the Google accounts OneClick can access.
          </p>
        </div>

        <Link
          href="/api/google/connect"
          className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground sm:self-auto"
        >
          <Plus className="size-4" />
          Connect Google
        </Link>
      </div>

      <div className="rounded-xl border bg-card">
        {accounts.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <div className="flex size-11 items-center justify-center rounded-full bg-muted">
              <Plus className="size-5 text-muted-foreground" />
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium">
                No Google accounts connected
              </p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Connect a Google account to let OneClick work with your Gmail
                and Calendar.
              </p>
            </div>
          </div>
        ) : (
          <div>
            {accounts.map((account, index) => {
              const isConnected = account.status === "connected";

              const hasGmail =
                isConnected &&
                account.grantedScopes.includes(GOOGLE_SCOPES.gmail);

              const hasCalendar =
                isConnected &&
                account.grantedScopes.includes(GOOGLE_SCOPES.calendar);

              return (
                <div key={account.id}>
                  {index > 0 && <Separator />}

                  <div className="space-y-4 p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <p className="truncate text-sm font-semibold">
                          {account.displayName || account.email}
                        </p>
                        <p className="truncate text-sm text-muted-foreground">
                          {account.email}
                        </p>
                      </div>

                      <AccountStatus status={account.status} />
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        AVAILABLE ACCESS
                      </p>

                      <div className="flex flex-wrap gap-2">
                        <Badge variant={hasGmail ? "secondary" : "outline"}>
                          <Mail data-icon="inline-start" />
                          Gmail
                          {hasGmail ? <Check data-icon="inline-end" /> : null}
                        </Badge>

                        <Badge variant={hasCalendar ? "secondary" : "outline"}>
                          <CalendarDays data-icon="inline-start" />
                          Calendar
                          {hasCalendar ? (
                            <Check data-icon="inline-end" />
                          ) : null}
                        </Badge>
                      </div>
                    </div>

                    {account.status !== "connected" && (
                      <Link
                        href="/api/google/connect"
                        className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
                      >
                        <RefreshCw className="size-3.5" />
                        Reconnect account
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
