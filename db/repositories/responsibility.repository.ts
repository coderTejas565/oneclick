import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/db/db";
import { emails } from "@/db/email-schema";
import { responsibilities } from "@/db/responsibility-schema";

/**
 * Fetch responsibilities that are currently actionable by the user.
 *
 * Source email is optional because responsibilities must survive
 * deletion of their original email.
 */
export async function getActionableResponsibilities(userId: string) {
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
    );
}

/**
 * Fetch responsibilities belonging to the authenticated user
 * for the requested lifecycle statuses.
 *
 * Only user-owned responsibilities are included.
 * Source email remains optional.
 */
export async function getResponsibilitiesByStatus(
  userId: string,
  statuses: ("deferred" | "completed" | "dismissed")[],
) {
  if (statuses.length === 0) {
    return [];
  }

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
      ),
    )
    .where(
      and(
        eq(responsibilities.userId, userId),
        eq(responsibilities.ownerType, "user"),
        inArray(responsibilities.status, statuses),
      ),
    )
    .orderBy(
      sql`CASE ${responsibilities.priority}
        WHEN 'urgent' THEN 0
        WHEN 'high' THEN 1
        WHEN 'medium' THEN 2
        WHEN 'low' THEN 3
      END`,
      sql`${responsibilities.deferredUntil} ASC NULLS LAST`,
      asc(responsibilities.createdAt),
    );
}

/**
 * Mark a responsibility as completed.
 */
export async function completeResponsibility(
  responsibilityId: string,
  userId: string,
) {
  const now = new Date();

  const [updated] = await db
    .update(responsibilities)
    .set({
      status: "completed",
      completedAt: now,
      dismissedAt: null,
      deferredUntil: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(responsibilities.id, responsibilityId),
        eq(responsibilities.userId, userId),
        eq(responsibilities.status, "open"),
      ),
    )
    .returning();

  return updated ?? null;
}

/**
 * Dismiss an open responsibility.
 */
export async function dismissResponsibility(
  responsibilityId: string,
  userId: string,
) {
  const now = new Date();

  const [updated] = await db
    .update(responsibilities)
    .set({
      status: "dismissed",
      dismissedAt: now,
      completedAt: null,
      deferredUntil: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(responsibilities.id, responsibilityId),
        eq(responsibilities.userId, userId),
        eq(responsibilities.status, "open"),
      ),
    )
    .returning();

  return updated ?? null;
}

/**
 * Defer an open responsibility until a specified date.
 */
export async function deferResponsibility(
  responsibilityId: string,
  userId: string,
  deferredUntil: Date,
) {
  const now = new Date();

  if (Number.isNaN(deferredUntil.getTime()) || deferredUntil <= now) {
    throw new Error("Deferred date must be in the future");
  }

  const [updated] = await db
    .update(responsibilities)
    .set({
      status: "deferred",
      deferredUntil,
      completedAt: null,
      dismissedAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(responsibilities.id, responsibilityId),
        eq(responsibilities.userId, userId),
        eq(responsibilities.status, "open"),
      ),
    )
    .returning();

  return updated ?? null;
}

/**
 * Restore a completed, dismissed, or deferred responsibility.
 */
export async function restoreResponsibility(
  responsibilityId: string,
  userId: string,
) {
  const now = new Date();

  const [updated] = await db
    .update(responsibilities)
    .set({
      status: "open",
      completedAt: null,
      dismissedAt: null,
      deferredUntil: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(responsibilities.id, responsibilityId),
        eq(responsibilities.userId, userId),
        sql`${responsibilities.status} IN ('completed', 'dismissed', 'deferred')`,
      ),
    )
    .returning();

  return updated ?? null;
}
