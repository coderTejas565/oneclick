import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/db/db";
import { outboxEvents } from "@/db/outbox-schema";
import {
  claimOutboxEvents,
  markOutboxEventDelivered,
  scheduleOutboxRetry,
} from "@/db/repositories/outbox.repository";

import { createEmailFixture } from "../helpers/email-fixture";

async function createOutboxEvent(googleAccountId: string) {
  const [event] = await db
    .insert(outboxEvents)
    .values({
      eventName: "email.analysis.requested",
      payload: { googleAccountId },
      dedupeKey: `test:${randomUUID()}`,
    })
    .returning();

  return event;
}

describe("Outbox repository", () => {
  it("allows concurrent dispatchers to claim different events", async () => {
    const fixture = await createEmailFixture();
    const eventIds: string[] = [];

    try {
      const firstEvent = await createOutboxEvent(fixture.googleAccountId);
      const secondEvent = await createOutboxEvent(fixture.googleAccountId);

      eventIds.push(firstEvent.id, secondEvent.id);

      const [firstClaim, secondClaim] = await Promise.all([
        claimOutboxEvents(1),
        claimOutboxEvents(1),
      ]);

      expect(firstClaim).toHaveLength(1);
      expect(secondClaim).toHaveLength(1);

      expect(firstClaim[0].id).not.toBe(secondClaim[0].id);

      expect([firstClaim[0].id, secondClaim[0].id].sort()).toEqual(
        [firstEvent.id, secondEvent.id].sort(),
      );

      expect(firstClaim[0].claimToken).toBeTruthy();
      expect(secondClaim[0].claimToken).toBeTruthy();

      expect(firstClaim[0].claimToken).not.toBe(secondClaim[0].claimToken);
    } finally {
      if (eventIds.length > 0) {
        await db.delete(outboxEvents).where(inArray(outboxEvents.id, eventIds));
      }

      await fixture.cleanup();
    }
  });

  it("allows another dispatcher to reclaim an expired event lease", async () => {
    const fixture = await createEmailFixture();
    const eventIds: string[] = [];

    try {
      const event = await createOutboxEvent(fixture.googleAccountId);
      eventIds.push(event.id);

      const [firstClaim] = await claimOutboxEvents(1);

      expect(firstClaim.id).toBe(event.id);

      if (!firstClaim.claimToken) {
        throw new Error("Expected first claim token");
      }

      // Expire the first dispatcher's lease.
      await db
        .update(outboxEvents)
        .set({
          claimedUntil: new Date(Date.now() - 1_000),
        })
        .where(eq(outboxEvents.id, event.id));

      // The expired owner must not mark the event delivered.
      expect(
        await markOutboxEventDelivered(event.id, firstClaim.claimToken),
      ).toBe(false);

      // Another dispatcher can reclaim the event.
      const [secondClaim] = await claimOutboxEvents(1);

      expect(secondClaim.id).toBe(event.id);
      expect(secondClaim.claimToken).not.toBe(firstClaim.claimToken);
      expect(secondClaim.attempts).toBe(2);
    } finally {
      if (eventIds.length > 0) {
        await db.delete(outboxEvents).where(inArray(outboxEvents.id, eventIds));
      }

      await fixture.cleanup();
    }
  });

  it("marks an event delivered only for the current claim owner", async () => {
    const fixture = await createEmailFixture();
    const eventIds: string[] = [];

    try {
      const event = await createOutboxEvent(fixture.googleAccountId);
      eventIds.push(event.id);

      const [claim] = await claimOutboxEvents(1);

      expect(claim.id).toBe(event.id);

      if (!claim.claimToken) {
        throw new Error("Expected claim token");
      }

      expect(await markOutboxEventDelivered(event.id, randomUUID())).toBe(
        false,
      );

      expect(await markOutboxEventDelivered(event.id, claim.claimToken)).toBe(
        true,
      );

      const [deliveredEvent] = await db
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.id, event.id),
            eq(outboxEvents.status, "delivered"),
          ),
        );

      expect(deliveredEvent).toBeDefined();
      expect(deliveredEvent.deliveredAt).toBeInstanceOf(Date);
      expect(deliveredEvent.claimToken).toBeNull();
      expect(deliveredEvent.claimedUntil).toBeNull();
    } finally {
      if (eventIds.length > 0) {
        await db.delete(outboxEvents).where(inArray(outboxEvents.id, eventIds));
      }

      await fixture.cleanup();
    }
  });

  it("schedules failed events for retry", async () => {
    const fixture = await createEmailFixture();
    const eventIds: string[] = [];

    try {
      const event = await createOutboxEvent(fixture.googleAccountId);
      eventIds.push(event.id);

      const [claim] = await claimOutboxEvents(1);

      expect(claim.id).toBe(event.id);

      if (!claim.claimToken) {
        throw new Error("Expected claim token");
      }

      const retryDelayMs = 60_000;

      // Capture PostgreSQL's clock instead of the application clock.
      const databaseTimeResult = await db.execute(
        sql`SELECT clock_timestamp() AS database_now`,
      );

      const databaseNow = new Date(
        databaseTimeResult.rows[0].database_now as string,
      );

      const scheduled = await scheduleOutboxRetry(
        event.id,
        claim.claimToken,
        "INNGEST_DELIVERY_FAILED",
        retryDelayMs,
      );

      expect(scheduled).toBe(true);

      const [retryEvent] = await db
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.id, event.id));

      expect(retryEvent.status).toBe("pending");
      expect(retryEvent.lastErrorCode).toBe("INNGEST_DELIVERY_FAILED");
      expect(retryEvent.claimToken).toBeNull();
      expect(retryEvent.claimedUntil).toBeNull();

      const clockToleranceMs = 1_000;

      expect(retryEvent.availableAt.getTime()).toBeGreaterThanOrEqual(
        databaseNow.getTime() + retryDelayMs - clockToleranceMs,
      );

      // It must not be claimable before availableAt.
      expect(await claimOutboxEvents(1)).toHaveLength(0);

      // Simulate the retry becoming due without waiting 60 seconds.
      await db
        .update(outboxEvents)
        .set({ availableAt: new Date(Date.now() - 1_000) })
        .where(eq(outboxEvents.id, event.id));

      const [retryClaim] = await claimOutboxEvents(1);

      expect(retryClaim.id).toBe(event.id);
      expect(retryClaim.attempts).toBe(2);
    } finally {
      if (eventIds.length > 0) {
        await db.delete(outboxEvents).where(inArray(outboxEvents.id, eventIds));
      }

      await fixture.cleanup();
    }
  });
});
