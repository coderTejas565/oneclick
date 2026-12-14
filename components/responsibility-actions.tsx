"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type ResponsibilityStatus = "open" | "deferred" | "completed" | "dismissed";

type Action = "complete" | "dismiss" | "defer" | "restore";

export function ResponsibilityActions({
  responsibilityId,
  status = "open",
}: {
  responsibilityId: string;
  status?: ResponsibilityStatus;
}) {
  const router = useRouter();

  const [pending, setPending] = useState<Action | null>(null);
  const [deferOpen, setDeferOpen] = useState(false);
  const [deferredUntil, setDeferredUntil] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function updateResponsibility(action: Action, date?: string) {
    setPending(action);
    setError(null);

    try {
      const response = await fetch(
        `/api/responsibilities/${responsibilityId}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            action === "defer"
              ? {
                  action,
                  deferredUntil: new Date(date!).toISOString(),
                }
              : { action },
          ),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Failed to update responsibility");
      }

      setDeferOpen(false);
      setDeferredUntil("");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again.",
      );
    } finally {
      setPending(null);
    }
  }

  function handleDefer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!deferredUntil) {
      setError("Please select a date and time.");
      return;
    }

    const selectedDate = new Date(deferredUntil);

    if (Number.isNaN(selectedDate.getTime()) || selectedDate <= new Date()) {
      setError("Choose a future date and time.");
      return;
    }

    void updateResponsibility("defer", deferredUntil);
  }

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap gap-2">
        {status === "open" && (
          <>
            <button
              type="button"
              disabled={pending !== null}
              onClick={() => void updateResponsibility("complete")}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending === "complete" ? "Completing..." : "Complete"}
            </button>

            <button
              type="button"
              disabled={pending !== null}
              onClick={() => {
                setError(null);
                setDeferOpen((open) => !open);
              }}
              className="rounded-md border px-3 py-2 text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              Defer
            </button>

            <button
              type="button"
              disabled={pending !== null}
              onClick={() => void updateResponsibility("dismiss")}
              className="rounded-md border px-3 py-2 text-sm text-destructive hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending === "dismiss" ? "Dismissing..." : "Dismiss"}
            </button>
          </>
        )}

        {status === "deferred" && (
          <>
            <button
              type="button"
              disabled={pending !== null}
              onClick={() => void updateResponsibility("restore")}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending === "restore" ? "Restoring..." : "Restore"}
            </button>

            <button
              type="button"
              disabled={pending !== null}
              onClick={() => void updateResponsibility("complete")}
              className="rounded-md border px-3 py-2 text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending === "complete" ? "Completing..." : "Complete"}
            </button>

            <button
              type="button"
              disabled={pending !== null}
              onClick={() => void updateResponsibility("dismiss")}
              className="rounded-md border px-3 py-2 text-sm text-destructive hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending === "dismiss" ? "Dismissing..." : "Dismiss"}
            </button>
          </>
        )}

        {(status === "completed" || status === "dismissed") && (
          <button
            type="button"
            disabled={pending !== null}
            onClick={() => void updateResponsibility("restore")}
            className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending === "restore" ? "Restoring..." : "Restore"}
          </button>
        )}
      </div>

      {status === "open" && deferOpen && (
        <form onSubmit={handleDefer} className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label
              htmlFor={`defer-${responsibilityId}`}
              className="text-xs font-medium text-muted-foreground"
            >
              Defer until
            </label>

            <input
              id={`defer-${responsibilityId}`}
              type="datetime-local"
              value={deferredUntil}
              onChange={(event) => setDeferredUntil(event.target.value)}
              disabled={pending !== null}
              className="rounded-md border bg-background px-3 py-2 text-sm"
              required
            />
          </div>

          <button
            type="submit"
            disabled={pending !== null || !deferredUntil}
            className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending === "defer" ? "Deferring..." : "Confirm defer"}
          </button>

          <button
            type="button"
            disabled={pending !== null}
            onClick={() => {
              setDeferOpen(false);
              setError(null);
            }}
            className="rounded-md border px-3 py-2 text-sm hover:bg-muted"
          >
            Cancel
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
