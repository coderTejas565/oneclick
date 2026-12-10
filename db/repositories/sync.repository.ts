import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, lte, ne, or, sql } from "drizzle-orm";

import { db } from "@/db/db";
import { syncRuns, syncStates } from "@/db/sync-schema";

const GMAIL_RESOURCE_TYPE = "gmail";
const GMAIL_RESOURCE_KEY = "mailbox";

const DEFAULT_LEASE_DURATION_MS = 5 * 60 * 1000;

export async function getGmailSyncState(googleAccountId: string) {
  const [state] = await db
    .select()
    .from(syncStates)
    .where(
      and(
        eq(syncStates.googleAccountId, googleAccountId),
        eq(syncStates.resourceType, GMAIL_RESOURCE_TYPE),
        eq(syncStates.resourceKey, GMAIL_RESOURCE_KEY),
      ),
    )
    .limit(1);

  return state ?? null;
}

export async function ensureGmailSyncState(googleAccountId: string) {
  const [created] = await db
    .insert(syncStates)
    .values({
      googleAccountId,
      resourceType: GMAIL_RESOURCE_TYPE,
      resourceKey: GMAIL_RESOURCE_KEY,
      status: "idle",
    })
    .onConflictDoNothing({
      target: [
        syncStates.googleAccountId,
        syncStates.resourceType,
        syncStates.resourceKey,
      ],
    })
    .returning();

  return created ?? getGmailSyncState(googleAccountId);
}

export async function acquireGmailSyncLease(
  googleAccountId: string,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
) {
  const state = await ensureGmailSyncState(googleAccountId);

  if (!state) {
    throw new Error("Failed to initialize Gmail sync state");
  }

  const now = new Date();
  const leaseToken = randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs);

  const [acquired] = await db
    .update(syncStates)
    .set({
      status: "running",
      leaseToken,
      leaseExpiresAt,
      lastErrorCode: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(syncStates.id, state.id),
        or(
          ne(syncStates.status, "running"),
          lte(syncStates.leaseExpiresAt, now),
        ),
      ),
    )
    .returning();

  if (!acquired) {
    return null;
  }

  return {
    state: acquired,
    leaseToken,
  };
}

export async function completeGmailSync(
  syncStateId: string,
  leaseToken: string,
  syncCursor?: string | null,
) {
  const now = new Date();

  const [completed] = await db
    .update(syncStates)
    .set({
      status: "idle",
      leaseToken: null,
      leaseExpiresAt: null,
      lastSuccessAt: now,
      lastErrorCode: null,
      ...(syncCursor !== undefined ? { syncCursor } : {}),
      updatedAt: now,
    })
    .where(
      and(
        eq(syncStates.id, syncStateId),
        eq(syncStates.leaseToken, leaseToken),
        eq(syncStates.status, "running"),
        gt(syncStates.leaseExpiresAt, now),
      ),
    )
    .returning();

  return completed ?? null;
}

export async function failGmailSync(
  syncStateId: string,
  leaseToken: string,
  errorCode: string,
) {
  const now = new Date();

  const [failed] = await db
    .update(syncStates)
    .set({
      status: "failed",
      leaseToken: null,
      leaseExpiresAt: null,
      lastErrorCode: errorCode,
      updatedAt: now,
    })
    .where(
      and(
        eq(syncStates.id, syncStateId),
        eq(syncStates.leaseToken, leaseToken),
        eq(syncStates.status, "running"),
        gt(syncStates.leaseExpiresAt, now),
      ),
    )
    .returning();

  return failed ?? null;
}

export async function renewGmailSyncLease(
  syncStateId: string,
  leaseToken: string,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
) {
  const now = new Date();

  const [renewed] = await db
    .update(syncStates)
    .set({
      leaseExpiresAt: new Date(now.getTime() + leaseDurationMs),
      updatedAt: now,
    })
    .where(
      and(
        eq(syncStates.id, syncStateId),
        eq(syncStates.leaseToken, leaseToken),
        eq(syncStates.status, "running"),
        gt(syncStates.leaseExpiresAt, now),
      ),
    )
    .returning();

  return renewed ?? null;
}

export async function createGmailSyncRun(googleAccountId: string) {
  const [run] = await db
    .insert(syncRuns)
    .values({
      googleAccountId,
      resourceType: GMAIL_RESOURCE_TYPE,
      resourceKey: GMAIL_RESOURCE_KEY,
      status: "running",
    })
    .returning();

  return run;
}

type GmailSyncRunResult = {
  itemsDiscovered: number;
  itemsProcessed: number;
  itemsFailed: number;
};

export async function completeGmailSyncRun(
  syncRunId: string,
  result: GmailSyncRunResult,
) {
  const now = new Date();

  const [completed] = await db
    .update(syncRuns)
    .set({
      status: "succeeded",
      ...result,
      finishedAt: sql`GREATEST(${syncRuns.startedAt}, ${now})`,
      errorCode: null,
    })
    .where(and(eq(syncRuns.id, syncRunId), eq(syncRuns.status, "running")))
    .returning();

  return completed ?? null;
}

export async function failGmailSyncRun(
  syncRunId: string,
  result: GmailSyncRunResult,
  errorCode: string,
  status: "partial" | "failed" = "failed",
) {
  const now = new Date();

  const [failed] = await db
    .update(syncRuns)
    .set({
      status,
      ...result,
      finishedAt: sql`GREATEST(${syncRuns.startedAt}, ${now})`,
      errorCode,
    })
    .where(and(eq(syncRuns.id, syncRunId), eq(syncRuns.status, "running")))
    .returning();

  return failed ?? null;
}

export async function recoverStaleGmailSyncRuns(googleAccountId: string) {
  const now = new Date();

  return db
    .update(syncRuns)
    .set({
      status: "failed",
      finishedAt: sql`GREATEST(${syncRuns.startedAt}, ${now})`,
      errorCode: "GMAIL_SYNC_INTERRUPTED",
    })
    .where(
      and(
        eq(syncRuns.googleAccountId, googleAccountId),
        eq(syncRuns.resourceType, GMAIL_RESOURCE_TYPE),
        eq(syncRuns.resourceKey, GMAIL_RESOURCE_KEY),
        eq(syncRuns.status, "running"),
      ),
    )
    .returning({
      id: syncRuns.id,
    });
}

export async function getGmailSyncRuns(googleAccountId: string, limit = 10) {
  const safeLimit = Math.max(1, Math.min(limit, 100));

  return db
    .select()
    .from(syncRuns)
    .where(
      and(
        eq(syncRuns.googleAccountId, googleAccountId),
        eq(syncRuns.resourceType, GMAIL_RESOURCE_TYPE),
        eq(syncRuns.resourceKey, GMAIL_RESOURCE_KEY),
      ),
    )
    .orderBy(desc(syncRuns.startedAt))
    .limit(safeLimit);
}
