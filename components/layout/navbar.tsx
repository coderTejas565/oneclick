"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";

import { ChevronDown, LogOut, Settings, LoaderCircle } from "lucide-react";

import { authClient } from "@/lib/auth-client";
import ThemeToggle from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";

interface NavbarProps {
  user: {
    name: string;
    email: string;
    image: string | null;
  };
}

function getInitials(name: string, email: string) {
  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return initials || email.charAt(0).toUpperCase();
}

export function Navbar({ user }: NavbarProps) {
  const router = useRouter();

  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function handleSignOut() {
    if (isSigningOut) return;

    setIsSigningOut(true);
    setSignOutError(null);

    try {
      const result = await authClient.signOut();

      if (result.error) {
        setSignOutError("Couldn't sign out. Please try again.");
        setIsSigningOut(false);
        return;
      }

      router.replace("/login");
      router.refresh();
    } catch {
      setSignOutError("Couldn't sign out. Please try again.");
      setIsSigningOut(false);
    }
  }

  const initials = getInitials(user.name, user.email);

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between border-b border-border bg-background/95 px-4 backdrop-blur sm:px-6">
      <div className="min-w-0">
        <p className="text-sm font-medium tracking-tight">Your workspace</p>
        <p className="hidden text-xs text-muted-foreground sm:block">
          Stay focused on what matters.
        </p>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <ThemeToggle />

        <details className="group relative">
          <summary
            aria-label="Open account menu"
            className="flex cursor-pointer list-none items-center gap-2 rounded-lg p-1.5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-3"
          >
            <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-xs font-semibold">
              {user.image ? (
                <Image
                  src={user.image}
                  alt=""
                  width={36}
                  height={36}
                  unoptimized
                  className="size-full object-cover"
                />
              ) : (
                initials
              )}
            </div>

            <div className="hidden min-w-0 text-left sm:block">
              <p className="max-w-36 truncate text-sm font-medium">
                {user.name}
              </p>
              <p className="max-w-36 truncate text-xs text-muted-foreground">
                {user.email}
              </p>
            </div>

            <ChevronDown className="hidden size-4 text-muted-foreground transition-transform group-open:rotate-180 sm:block" />
          </summary>

          <div className="absolute right-0 top-full mt-2 w-64 rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-lg">
            <div className="border-b border-border px-3 py-3">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {user.email}
              </p>
            </div>

            <Link
              href="/app/settings"
              className="mt-2 flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Settings className="size-4" />
              Account settings
            </Link>

            {signOutError && (
              <p role="alert" className="px-3 py-2 text-xs text-destructive">
                {signOutError}
              </p>
            )}

            <Button
              variant="ghost"
              disabled={isSigningOut}
              onClick={handleSignOut}
              className="mt-1 w-full justify-start gap-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              {isSigningOut ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <LogOut className="size-4" />
              )}

              {isSigningOut ? "Signing out..." : "Sign out"}
            </Button>
          </div>
        </details>
      </div>
    </header>
  );
}
