"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type SyncState = {
  status: string;
  lastSyncedAt: string | null;
};

type ApiErrorResponse = {
  error?: {
    message?: string;
  };
};

async function getApiErrorMessage(response: Response): Promise<string> {
  try {
    const data: ApiErrorResponse = await response.json();

    if (
      typeof data.error?.message === "string" &&
      data.error.message.length > 0
    ) {
      return data.error.message;
    }
  } catch {
    // Response was not valid JSON.
  }

  return "Something went wrong. Please try again.";
}

export function SyncStatusCard() {
  const router = useRouter();

  const [loading, setLoading] = useState(false);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function loadStatus(): Promise<SyncState> {
    const response = await fetch("/api/sync/status");

    if (!response.ok) {
      throw new Error(await getApiErrorMessage(response));
    }

    return response.json();
  }

  async function handleSync() {
    try {
      setLoading(true);
      setErrorMessage(null);

      const response = await fetch("/api/sync", {
        method: "POST",
      });

      if (!response.ok) {
        throw new Error(await getApiErrorMessage(response));
      }

      const status = await loadStatus();

      setSyncState(status);
      router.refresh();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to sync inbox. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let ignore = false;

    async function fetchInitialStatus() {
      try {
        const status = await loadStatus();

        if (!ignore) {
          setSyncState(status);
        }
      } catch (error) {
        if (!ignore) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "Unable to load sync status.",
          );
        }
      }
    }

    void fetchInitialStatus();

    return () => {
      ignore = true;
    };
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Inbox Sync</CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        <div>
          <p className="text-sm text-muted-foreground">Status</p>

          <p className="font-medium">{syncState?.status ?? "Loading..."}</p>
        </div>

        <div>
          <p className="text-sm text-muted-foreground">Last Synced</p>

          <p>
            {syncState?.lastSyncedAt
              ? new Date(syncState.lastSyncedAt).toLocaleString()
              : "Never"}
          </p>
        </div>

        {errorMessage && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage}
          </p>
        )}

        <Button onClick={handleSync} disabled={loading}>
          <RefreshCw
            className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`}
          />

          {loading ? "Syncing..." : "Sync Inbox"}
        </Button>
      </CardContent>
    </Card>
  );
}
