import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db/db";
import { emails } from "@/db/email-schema";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { googleAccounts } from "@/db/google-account-schema";
import { responsibilities } from "@/db/responsibility-schema";
import { suggestedActions } from "@/db/suggested-action-schema";

const PREVIEW_LIMIT = 5;

async function getOpenResponsibilityPreview(userId: string) {
  return db
    .select({
      responsibility: responsibilities,
      sourceEmail: {
        id: emails.id,
        subject: emails.subject,
        fromAddress: emails.fromAddress,
        receivedAt: emails.receivedAt,
      },
    })
    .from(responsibilities)
    .leftJoin(
      emails,
      and(
        eq(emails.id, responsibilities.emailId),
        eq(emails.googleAccountId, responsibilities.googleAccountId),
        isNull(emails.deletedAt),
      ),
    )
    .where(
      and(
        eq(responsibilities.userId, userId),
        eq(responsibilities.ownerType, "user"),
        eq(responsibilities.status, "open"),
      ),
    )
    .orderBy(
      sql`CASE ${responsibilities.priority}
        WHEN 'urgent' THEN 0
        WHEN 'high' THEN 1
        WHEN 'medium' THEN 2
        WHEN 'low' THEN 3
      END`,
      sql`${responsibilities.deadlineAt} ASC NULLS LAST`,
      asc(responsibilities.createdAt),
    )
    .limit(PREVIEW_LIMIT);
}

async function getOpenResponsibilityCount(userId: string) {
  const [result] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(responsibilities)
    .where(
      and(
        eq(responsibilities.userId, userId),
        eq(responsibilities.ownerType, "user"),
        eq(responsibilities.status, "open"),
      ),
    );

  return result?.count ?? 0;
}

async function getPendingSuggestionPreview(userId: string) {
  return db
    .select({
      suggestion: suggestedActions,
      sourceEmail: {
        id: emails.id,
        subject: emails.subject,
        fromAddress: emails.fromAddress,
        receivedAt: emails.receivedAt,
      },
    })
    .from(suggestedActions)
    .innerJoin(
      emails,
      and(
        eq(emails.id, suggestedActions.emailId),
        eq(emails.googleAccountId, suggestedActions.googleAccountId),
        isNull(emails.deletedAt),
      ),
    )
    .where(
      and(
        eq(suggestedActions.userId, userId),
        eq(suggestedActions.status, "pending"),
      ),
    )
    .orderBy(desc(suggestedActions.createdAt))
    .limit(PREVIEW_LIMIT);
}

async function getPendingSuggestionCount(userId: string) {
  const [result] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(suggestedActions)
    .innerJoin(
      emails,
      and(
        eq(emails.id, suggestedActions.emailId),
        eq(emails.googleAccountId, suggestedActions.googleAccountId),
        isNull(emails.deletedAt),
      ),
    )
    .where(
      and(
        eq(suggestedActions.userId, userId),
        eq(suggestedActions.status, "pending"),
      ),
    );

  return result?.count ?? 0;
}

async function getRecentEmails(userId: string) {
  const latestAnalysis = db
    .selectDistinctOn([emailAnalyses.emailId], {
      emailId: emailAnalyses.emailId,
      status: emailAnalyses.status,
    })
    .from(emailAnalyses)
    .orderBy(emailAnalyses.emailId, desc(emailAnalyses.runNumber))
    .as("latest_email_analysis");

  return db
    .select({
      email: {
        id: emails.id,
        subject: emails.subject,
        snippet: emails.snippet,
        fromAddress: emails.fromAddress,
        receivedAt: emails.receivedAt,
        isUnread: emails.isUnread,
        hasAttachments: emails.hasAttachments,
      },
      latestAnalysisStatus: latestAnalysis.status,
      currentAnalysis: {
        summary: emailAnalyses.summary,
        category: emailAnalyses.category,
        priority: emailAnalyses.priority,
      },
    })
    .from(emails)
    .innerJoin(
      googleAccounts,
      and(
        eq(googleAccounts.id, emails.googleAccountId),
        eq(googleAccounts.userId, userId),
      ),
    )
    .leftJoin(latestAnalysis, eq(latestAnalysis.emailId, emails.id))
    .leftJoin(
      emailAnalyses,
      and(
        eq(emailAnalyses.emailId, emails.id),
        eq(emailAnalyses.isCurrent, true),
        eq(emailAnalyses.status, "succeeded"),
      ),
    )
    .where(isNull(emails.deletedAt))
    .orderBy(desc(emails.receivedAt))
    .limit(PREVIEW_LIMIT);
}

async function getAnalysisHealth(userId: string) {
  const userEmails = db
    .select({
      id: emails.id,
    })
    .from(emails)
    .innerJoin(
      googleAccounts,
      and(
        eq(googleAccounts.id, emails.googleAccountId),
        eq(googleAccounts.userId, userId),
      ),
    )
    .where(isNull(emails.deletedAt))
    .as("user_emails");

  const latestAnalysis = db
    .selectDistinctOn([emailAnalyses.emailId], {
      emailId: emailAnalyses.emailId,
      status: emailAnalyses.status,
    })
    .from(emailAnalyses)
    .innerJoin(userEmails, eq(userEmails.id, emailAnalyses.emailId))
    .orderBy(emailAnalyses.emailId, desc(emailAnalyses.runNumber))
    .as("latest_analysis");

  const [result] = await db
    .select({
      queued: sql<number>`
        count(*) FILTER (
          WHERE ${latestAnalysis.status} = 'queued'
        )::int
      `,
      processing: sql<number>`
        count(*) FILTER (
          WHERE ${latestAnalysis.status} = 'processing'
        )::int
      `,
      failed: sql<number>`
        count(*) FILTER (
          WHERE ${latestAnalysis.status} = 'failed'
        )::int
      `,
      succeeded: sql<number>`
        count(*) FILTER (
          WHERE ${latestAnalysis.status} = 'succeeded'
        )::int
      `,
    })
    .from(latestAnalysis);

  return {
    queued: result?.queued ?? 0,
    processing: result?.processing ?? 0,
    failed: result?.failed ?? 0,
    succeeded: result?.succeeded ?? 0,
  };
}

export async function getOverviewSnapshot(userId: string) {
  const [
    openResponsibilities,
    openResponsibilityCount,
    pendingSuggestions,
    pendingSuggestionCount,
    recentEmails,
    analysisHealth,
  ] = await Promise.all([
    getOpenResponsibilityPreview(userId),
    getOpenResponsibilityCount(userId),
    getPendingSuggestionPreview(userId),
    getPendingSuggestionCount(userId),
    getRecentEmails(userId),
    getAnalysisHealth(userId),
  ]);

  return {
    openResponsibilities,
    pendingSuggestions,
    recentEmails,
    counts: {
      openResponsibilities: openResponsibilityCount,
      pendingSuggestions: pendingSuggestionCount,
      ...analysisHealth,
    },
  };
}
