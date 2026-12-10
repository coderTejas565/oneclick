import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";

import { db } from "@/db/db";
import { outboxEvents } from "@/db/outbox-schema";

const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_LEASE_DURATION_MS = 60_000;

export type ClaimedOutboxEvent = typeof outboxEvents.$inferSelect;

function validatePositiveInteger(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive safe integer`);
  }
}

/**
 * Atomically claims available outbox events.
 *
 * PostgreSQL's clock is the source of truth for availability and leases.
 * SKIP LOCKED allows multiple dispatchers to claim different rows
 * without waiting for each other.
 */
export async function claimOutboxEvents(
  batchSize = DEFAULT_BATCH_SIZE,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
): Promise<ClaimedOutboxEvent[]> {
  validatePositiveInteger(batchSize, "batchSize");
  validatePositiveInteger(leaseDurationMs, "leaseDurationMs");

  const claimToken = randomUUID();

  return db.transaction(async (tx) => {
    const candidates = await tx
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.status, "pending"),
          lte(outboxEvents.availableAt, sql`now()`),
          or(
            isNull(outboxEvents.claimedUntil),
            lte(outboxEvents.claimedUntil, sql`now()`),
          ),
        ),
      )
      .orderBy(asc(outboxEvents.availableAt), asc(outboxEvents.createdAt))
      .limit(batchSize)
      .for("update", { skipLocked: true });

    if (candidates.length === 0) {
      return [];
    }

    const ids = candidates.map((event) => event.id);

    return tx
      .update(outboxEvents)
      .set({
        claimToken,
        claimedUntil: sql`now() + (${leaseDurationMs} * interval '1 millisecond')`,
        attempts: sql`${outboxEvents.attempts} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(inArray(outboxEvents.id, ids), eq(outboxEvents.status, "pending")),
      )
      .returning();
  });
}

/**
 * Marks an event delivered only if this dispatcher still owns
 * an unexpired claim.
 */
export async function markOutboxEventDelivered(
  eventId: string,
  claimToken: string,
): Promise<boolean> {
  const result = await db
    .update(outboxEvents)
    .set({
      status: "delivered",
      deliveredAt: sql`now()`,
      claimToken: null,
      claimedUntil: null,
      lastErrorCode: null,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(outboxEvents.id, eventId),
        eq(outboxEvents.claimToken, claimToken),
        eq(outboxEvents.status, "pending"),
        gt(outboxEvents.claimedUntil, sql`now()`),
      ),
    )
    .returning({ id: outboxEvents.id });

  return result.length > 0;
}

/**
 * Releases a failed claim and schedules another delivery attempt,
 * provided the dispatcher still owns an unexpired claim.
 */
export async function scheduleOutboxRetry(
  eventId: string,
  claimToken: string,
  errorCode: string,
  retryDelayMs: number,
): Promise<boolean> {
  validatePositiveInteger(retryDelayMs, "retryDelayMs");

  if (!errorCode.trim()) {
    throw new Error("errorCode must not be empty");
  }

  const result = await db
    .update(outboxEvents)
    .set({
      claimToken: null,
      claimedUntil: null,
      availableAt: sql`now() + (${retryDelayMs} * interval '1 millisecond')`,
      lastErrorCode: errorCode,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(outboxEvents.id, eventId),
        eq(outboxEvents.claimToken, claimToken),
        eq(outboxEvents.status, "pending"),
        gt(outboxEvents.claimedUntil, sql`now()`),
      ),
    )
    .returning({ id: outboxEvents.id });

  return result.length > 0;
}
