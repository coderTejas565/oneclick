"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";

import {
  Inbox,
  Calendar,
  Settings,
  Command,
  PanelLeftClose,
  PanelLeftOpen,
  Zap,
  ListChecks,
} from "lucide-react";

const links = [
  {
    href: "/app",
    label: "Overview",
    icon: Command,
  },
  {
    href: "/app/action-required",
    label: "Action Required",
    icon: ListChecks,
  },
  {
    href: "/app/inbox",
    label: "All Emails",
    icon: Inbox,
  },
  {
    href: "/app/calendar",
    label: "Calendar",
    icon: Calendar,
  },
  {
    href: "/app/settings",
    label: "Settings",
    icon: Settings,
  },
];

interface SidebarProps {
  initialCollapsed: boolean;
}

const SIDEBAR_COOKIE = "oneclick-sidebar";

export function Sidebar({ initialCollapsed }: SidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(initialCollapsed);

  function toggleSidebar() {
    setCollapsed((previous) => {
      const next = !previous;

      document.cookie = [
        `${SIDEBAR_COOKIE}=${next ? "collapsed" : "expanded"}`,
        "path=/",
        "max-age=31536000",
        "samesite=lax",
      ].join("; ");

      return next;
    });
  }

  function isActive(href: string) {
    return href === "/app"
      ? pathname === "/app"
      : pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`
          sticky top-0 hidden h-svh shrink-0 flex-col
          border-r border-border bg-background
          transition-[width] duration-200 ease-in-out
          md:flex
          ${collapsed ? "w-16" : "w-64"}
        `}
      >
        <div className="flex h-16 shrink-0 items-center border-b border-border px-4">
          {!collapsed && (
            <Link href="/app" className="flex min-w-0 items-center gap-2">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Zap className="size-4" />
              </div>

              <div className="min-w-0">
                <h2 className="font-semibold tracking-tight">OneClick</h2>
                <p className="text-xs text-muted-foreground">
                  AI productivity workspace
                </p>
              </div>
            </Link>
          )}

          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            className={`
              flex size-9 shrink-0 items-center justify-center rounded-lg
              text-muted-foreground transition-colors
              hover:bg-muted hover:text-foreground
              focus-visible:outline-none focus-visible:ring-2
              focus-visible:ring-ring
              ${collapsed ? "mx-auto" : "ml-auto"}
            `}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </button>
        </div>

        <nav
          aria-label="Primary navigation"
          className="flex-1 space-y-1 overflow-y-auto p-3"
        >
          {links.map((link) => {
            const Icon = link.icon;
            const active = isActive(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                title={collapsed ? link.label : undefined}
                aria-current={active ? "page" : undefined}
                className={`
                  flex min-h-10 items-center rounded-lg text-sm
                  transition-colors
                  focus-visible:outline-none focus-visible:ring-2
                  focus-visible:ring-ring
                  ${collapsed ? "justify-center px-2" : "gap-3 px-3"}
                  ${
                    active
                      ? "bg-primary/10 font-medium text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }
                `}
              >
                <Icon className="size-4 shrink-0" />
                <span className={collapsed ? "sr-only" : "truncate"}>
                  {link.label}
                </span>
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile primary navigation"
        className="
          fixed inset-x-0 bottom-0 z-40 grid grid-cols-5
          border-t border-border bg-background/95
          pb-[env(safe-area-inset-bottom)]
          backdrop-blur md:hidden
        "
      >
        {links.map((link) => {
          const Icon = link.icon;
          const active = isActive(link.href);

          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active ? "page" : undefined}
              className={`
                flex min-h-16 flex-col items-center justify-center gap-1
                px-1 text-center transition-colors
                focus-visible:outline-none focus-visible:ring-2
                focus-visible:ring-inset focus-visible:ring-ring
                ${
                  active
                    ? "font-medium text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }
              `}
            >
              <Icon className="size-5 shrink-0" />
              <span className="max-w-full truncate text-[10px] leading-tight">
                {link.label}
              </span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
