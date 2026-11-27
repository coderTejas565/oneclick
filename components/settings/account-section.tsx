import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";

import { CalendarDays, ShieldCheck, UserRound } from "lucide-react";

interface AccountSectionProps {
  name: string;
  email: string;
  image: string | null;
  emailVerified: boolean;
  createdAt: Date;
}

function getInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export function AccountSection({
  name,
  email,
  image,
  emailVerified,
  createdAt,
}: AccountSectionProps) {
  const memberSince = new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
  }).format(createdAt);

  return (
    <section className="space-y-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Account</h2>
        <p className="text-sm text-muted-foreground">
          Your OneClick identity and account information.
        </p>
      </div>

      <div className="rounded-xl border bg-card">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
          <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted text-lg font-semibold">
            {image ? (
              <img
                src={image}
                alt={`${name}'s profile`}
                className="size-full object-cover"
              />
            ) : (
              getInitials(name)
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="truncate text-base font-semibold">{name}</h3>

            <p className="truncate text-sm text-muted-foreground">{email}</p>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {emailVerified ? (
                <Badge variant="secondary">
                  <ShieldCheck data-icon="inline-start" />
                  Verified email
                </Badge>
              ) : (
                <Badge variant="outline">Email not verified</Badge>
              )}
            </div>
          </div>
        </div>

        <Separator />

        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <div className="flex items-start gap-3">
            <UserRound className="mt-0.5 size-4 text-muted-foreground" />

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Account name</p>
              <p className="text-sm font-medium">{name}</p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <CalendarDays className="mt-0.5 size-4 text-muted-foreground" />

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Member since</p>
              <p className="text-sm font-medium">{memberSince}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
