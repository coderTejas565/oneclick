"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Send } from "lucide-react";

import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type SuggestedReplyEditorProps = {
  suggestionId: string;
  initialBody: string;
  status: "pending" | "prepared" | "dismissed" | "superseded";
};

type PrepareReplyResponse = {
  success: true;
  pendingAction: {
    id: string;
    actionType: string;
    status: string;
    expiresAt: string | null;
    createdAt: string;
  };
};

type ApiErrorResponse = {
  error?: {
    message?: string;
  };
};

export function SuggestedReplyEditor({
  suggestionId,
  initialBody,
  status,
}: SuggestedReplyEditorProps) {
  const [body, setBody] = useState(initialBody);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPrepared, setIsPrepared] = useState(status === "prepared");
  const [error, setError] = useState<string | null>(null);

  const isReadOnly = isPrepared || status !== "pending";

  async function handlePrepare() {
    if (isSubmitting || isReadOnly) return;

    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(
        `/api/suggested-actions/${suggestionId}/prepare-reply`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ body }),
        },
      );

      const data: unknown = await response.json();

      if (!response.ok) {
        const apiError = data as ApiErrorResponse;

        throw new Error(
          apiError.error?.message || "Unable to prepare this reply.",
        );
      }

      const result = data as PrepareReplyResponse;

      if (
        !result.success ||
        result.pendingAction.status !== "pending_approval"
      ) {
        throw new Error("The server returned an unexpected response.");
      }

      setIsPrepared(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while preparing the reply.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (status === "dismissed" || status === "superseded") {
    return (
      <div className="rounded-lg border p-4">
        <Badge variant="outline">{status}</Badge>
        <p className="mt-2 text-sm text-muted-foreground">
          This suggestion is no longer available for preparation.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Reply draft</h2>

        {isPrepared && (
          <Badge variant="secondary">
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
            Prepared
          </Badge>
        )}
      </div>

      <Textarea
        value={body}
        onChange={(event) => setBody(event.target.value)}
        disabled={isReadOnly || isSubmitting}
        rows={12}
        maxLength={10_000}
        aria-label="Editable suggested reply"
        className="min-h-[260px] resize-y leading-7"
      />

      <div className="flex justify-between text-xs text-muted-foreground">
        <span>Review the content before preparing.</span>
        <span>{body.length.toLocaleString("en-IN")} / 10,000</span>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {isPrepared ? (
        <div
          role="status"
          className="rounded-lg border border-green-600/30 bg-green-600/5 p-4"
        >
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-green-600" />
            Draft prepared successfully
          </div>

          <p className="mt-2 text-sm text-muted-foreground">
            Your reply is saved and awaiting your explicit approval. No email
            has been sent.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <Button
            onClick={handlePrepare}
            disabled={
              isSubmitting || !body.trim() || body.trim().length > 10_000
            }
            className="w-full sm:w-auto"
          >
            {isSubmitting ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Send className="mr-2 h-4 w-4" />
            )}

            {isSubmitting ? "Preparing draft..." : "Prepare draft"}
          </Button>

          <p className="text-xs text-muted-foreground">
            This saves a draft for review. It does not send an email.
          </p>
        </div>
      )}
    </div>
  );
}
