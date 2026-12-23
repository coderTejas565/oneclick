import { randomUUID } from "node:crypto";
import { and, eq, gt, lte, ne, or, sql } from "drizzle-orm";

import { db } from "@/db/db";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { emails } from "@/db/email-schema";
import { googleAccounts } from "@/db/google-account-schema";
import { responsibilities } from "@/db/responsibility-schema";
import { suggestedActions } from "@/db/suggested-action-schema";

import type {
  EmailAnalysis,
  ResponsibilityAnalysis,
} from "@/core/ai/schemas/email-analysis.schema";

const DEFAULT_LEASE_DURATION_MS = 10 * 60 * 1000;

function normalizeMatchValue(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function responsibilityKey(item: ResponsibilityAnalysis) {
  return [
    normalizeMatchValue(item.title),
    item.ownerType,
    normalizeMatchValue(item.ownerName),
  ].join("|");
}

function sameResponsibility(
  existing: typeof responsibilities.$inferSelect,
  incoming: ResponsibilityAnalysis,
) {
  return (
    normalizeMatchValue(existing.title) ===
      normalizeMatchValue(incoming.title) &&
    existing.ownerType === incoming.ownerType &&
    normalizeMatchValue(existing.ownerName) ===
      normalizeMatchValue(incoming.ownerName)
  );
}

function toResponsibilityValues(responsibility: ResponsibilityAnalysis) {
  return {
    title: responsibility.title,
    description: responsibility.description,
    ownerType: responsibility.ownerType,
    ownerName: responsibility.ownerName,
    priority: responsibility.priority,
    deadlineText: responsibility.deadlineText,
    deadlineType: responsibility.deadlineType,
    deadlineAt: responsibility.deadlineAt
      ? new Date(responsibility.deadlineAt)
      : null,
  };
}

export async function claimEmailAnalysis(
  analysisId: string,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
) {
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new Error("Invalid analysis lease duration");
  }

  const now = new Date();
  const claimToken = randomUUID();
  const claimedUntil = new Date(now.getTime() + leaseDurationMs);

  // Atomically claim queued or expired processing runs.
  const [claimedAnalysis] = await db
    .update(emailAnalyses)
    .set({
      status: "processing",
      claimToken,
      claimedUntil,
      startedAt: sql`COALESCE(${emailAnalyses.startedAt}, ${now})`,
      updatedAt: now,
    })
    .where(
      and(
        eq(emailAnalyses.id, analysisId),
        or(
          eq(emailAnalyses.status, "queued"),
          and(
            eq(emailAnalyses.status, "processing"),
            lte(emailAnalyses.claimedUntil, now),
          ),
        ),
      ),
    )
    .returning();

  if (!claimedAnalysis) {
    return null;
  }

  // Load the source email and its account owner.
  const [context] = await db
    .select({
      email: emails,
      googleAccount: googleAccounts,
    })
    .from(emails)
    .innerJoin(googleAccounts, eq(emails.googleAccountId, googleAccounts.id))
    .where(eq(emails.id, claimedAnalysis.emailId))
    .limit(1);

  if (!context) {
    throw new Error("Analysis source email or Google account not found");
  }

  if (context.email.deletedAt) {
    throw new Error("Cannot analyze a deleted email");
  }

  return {
    analysis: claimedAnalysis,
    email: context.email,
    userId: context.googleAccount.userId,
    claimToken,
    claimedUntil,
  };
}

export async function completeEmailAnalysis(input: {
  analysisId: string;
  claimToken: string;
  result: EmailAnalysis;
}) {
  return db.transaction(async (tx) => {
    const now = new Date();

    // Lock the analysis row before checking claim ownership.
    const [analysis] = await tx
      .select()
      .from(emailAnalyses)
      .where(eq(emailAnalyses.id, input.analysisId))
      .for("update")
      .limit(1);

    if (
      !analysis ||
      analysis.status !== "processing" ||
      analysis.claimToken !== input.claimToken ||
      !analysis.claimedUntil ||
      analysis.claimedUntil <= now
    ) {
      throw new Error("Analysis claim is no longer valid");
    }

    const [context] = await tx
      .select({
        email: emails,
        googleAccount: googleAccounts,
      })
      .from(emails)
      .innerJoin(googleAccounts, eq(emails.googleAccountId, googleAccounts.id))
      .where(eq(emails.id, analysis.emailId))
      .limit(1);

    if (!context || context.email.deletedAt) {
      throw new Error("Analysis source email is unavailable");
    }

    const { email, googleAccount } = context;

    // Retire the previous current analysis.
    await tx
      .update(emailAnalyses)
      .set({
        isCurrent: false,
        updatedAt: now,
      })
      .where(
        and(
          eq(emailAnalyses.emailId, analysis.emailId),
          eq(emailAnalyses.isCurrent, true),
        ),
      );

    // Promote this run to the current successful analysis.
    const [completedAnalysis] = await tx
      .update(emailAnalyses)
      .set({
        status: "succeeded",
        isCurrent: true,
        category: input.result.category,
        priority: input.result.priority,
        summary: input.result.summary,
        confidence: input.result.confidence,
        result: input.result as Record<string, unknown>,
        errorCode: null,
        completedAt: now,
        claimToken: null,
        claimedUntil: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(emailAnalyses.id, input.analysisId),
          eq(emailAnalyses.claimToken, input.claimToken),
          gt(emailAnalyses.claimedUntil, now),
        ),
      )
      .returning();

    if (!completedAnalysis) {
      throw new Error("Failed to complete analysis: claim lost");
    }

    // Lock existing responsibilities for this email.
    const existingResponsibilities = await tx
      .select()
      .from(responsibilities)
      .where(
        and(
          eq(responsibilities.emailId, email.id),
          eq(responsibilities.userId, googleAccount.userId),
          eq(responsibilities.googleAccountId, email.googleAccountId),
        ),
      )
      .for("update");

    let created = 0;
    let matched = 0;
    let updated = 0;

    // Maps each original AI responsibility index to its persisted database ID.
    // Null means the responsibility could not be safely resolved.
    const responsibilityIdsByIndex: Array<string | null> = [];

    const seenIncoming = new Map<string, string | null>();

    for (const [index, incoming] of input.result.responsibilities.entries()) {
      const key = responsibilityKey(incoming);

      // Duplicate AI responsibilities reuse the first result's mapping.
      if (seenIncoming.has(key)) {
        responsibilityIdsByIndex[index] = seenIncoming.get(key) ?? null;
        continue;
      }

      const candidates = existingResponsibilities.filter((existing) =>
        sameResponsibility(existing, incoming),
      );

      // Never guess when multiple existing responsibilities match.
      if (candidates.length > 1) {
        seenIncoming.set(key, null);
        responsibilityIdsByIndex[index] = null;
        continue;
      }

      const existing = candidates[0];

      if (existing) {
        matched++;

        const updateValues: Partial<typeof responsibilities.$inferInsert> = {
          lastSeenAnalysisId: analysis.id,
          updatedAt: now,
        };

        // Preserve user edits and lifecycle decisions.
        if (!existing.isUserEdited && existing.status === "open") {
          Object.assign(updateValues, toResponsibilityValues(incoming));
          updated++;
        }

        await tx
          .update(responsibilities)
          .set(updateValues)
          .where(eq(responsibilities.id, existing.id));

        seenIncoming.set(key, existing.id);
        responsibilityIdsByIndex[index] = existing.id;

        continue;
      }

      const [createdResponsibility] = await tx
        .insert(responsibilities)
        .values({
          userId: googleAccount.userId,
          googleAccountId: email.googleAccountId,
          emailId: email.id,
          originAnalysisId: analysis.id,
          lastSeenAnalysisId: analysis.id,
          ...toResponsibilityValues(incoming),
          sourceSubject: email.subject,
          sourceSender: email.fromAddress.email,
          sourceReceivedAt: email.receivedAt,
        })
        .returning({
          id: responsibilities.id,
        });

      if (!createdResponsibility) {
        throw new Error("Failed to create responsibility");
      }

      created++;

      seenIncoming.set(key, createdResponsibility.id);
      responsibilityIdsByIndex[index] = createdResponsibility.id;
    }

    // Supersede older unprepared suggestions for this email.
    // Prepared and dismissed suggestions are intentionally preserved.
    const supersededActions = await tx
      .update(suggestedActions)
      .set({
        status: "superseded",
        updatedAt: now,
      })
      .where(
        and(
          eq(suggestedActions.emailId, email.id),
          ne(suggestedActions.analysisId, analysis.id),
          eq(suggestedActions.status, "pending"),
        ),
      )
      .returning({
        id: suggestedActions.id,
      });

    // Persist suggestions from the current analysis.
    if (input.result.suggestedActions.length > 0) {
      await tx.insert(suggestedActions).values(
        input.result.suggestedActions.map((suggestion, suggestionIndex) => {
          let proposal;

          switch (suggestion.type) {
            case "draft_reply":
              proposal = {
                version: 1 as const,
                type: "draft_reply" as const,
                body: suggestion.body,
              };
              break;

            case "schedule_meeting":
              proposal = {
                version: 1 as const,
                type: "schedule_meeting" as const,
                summary: suggestion.summary,
                description: suggestion.description,
                proposedTimeText: suggestion.proposedTimeText,
                location: suggestion.location,
              };
              break;

            case "review":
              proposal = {
                version: 1 as const,
                type: "review" as const,
              };
              break;
          }

          const responsibilityId =
            suggestion.responsibilityIndex === null
              ? null
              : (responsibilityIdsByIndex[suggestion.responsibilityIndex] ??
                null);

          return {
            userId: googleAccount.userId,
            googleAccountId: email.googleAccountId,
            emailId: email.id,
            analysisId: analysis.id,
            suggestionIndex,
            responsibilityId,
            type: suggestion.type,
            title: suggestion.title,
            reason: suggestion.reason,
            proposal,
          };
        }),
      );
    }

    return {
      analysisId: analysis.id,
      status: "succeeded" as const,
      responsibilities: {
        created,
        matched,
        updated,
      },
      suggestedActions: {
        created: input.result.suggestedActions.length,
        superseded: supersededActions.length,
      },
    };
  });
}

export async function releaseEmailAnalysisClaim(input: {
  analysisId: string;
  claimToken: string;
  errorCode: string;
}): Promise<boolean> {
  const now = new Date();

  const [released] = await db
    .update(emailAnalyses)
    .set({
      status: "queued",
      claimToken: null,
      claimedUntil: null,
      errorCode: input.errorCode,
      updatedAt: now,
    })
    .where(
      and(
        eq(emailAnalyses.id, input.analysisId),
        eq(emailAnalyses.status, "processing"),
        eq(emailAnalyses.claimToken, input.claimToken),
        gt(emailAnalyses.claimedUntil, now),
      ),
    )
    .returning({ id: emailAnalyses.id });

  return Boolean(released);
}

export async function failEmailAnalysis(input: {
  analysisId: string;
  claimToken: string;
  errorCode: string;
}): Promise<boolean> {
  const now = new Date();

  const [failed] = await db
    .update(emailAnalyses)
    .set({
      status: "failed",
      claimToken: null,
      claimedUntil: null,
      errorCode: input.errorCode,
      completedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(emailAnalyses.id, input.analysisId),
        eq(emailAnalyses.status, "processing"),
        eq(emailAnalyses.claimToken, input.claimToken),
        gt(emailAnalyses.claimedUntil, now),
      ),
    )
    .returning({ id: emailAnalyses.id });

  return Boolean(failed);
}
