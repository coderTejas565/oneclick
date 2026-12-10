import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "@/db/db";
import { syncStates } from "@/db/sync-schema";

import { syncRuns } from "@/db/sync-schema";

import {
  acquireGmailSyncLease,
  completeGmailSync,
  failGmailSync,
  renewGmailSyncLease,
  recoverStaleGmailSyncRuns,
} from "@/db/repositories/sync.repository";

import { createEmailFixture } from "../helpers/email-fixture";

describe("Gmail sync repository", () => {
  it("prevents stale lease owners from modifying sync state", async () => {
    const fixture = await createEmailFixture();

    try {
      // 1. First worker acquires the lease.
      const firstLease = await acquireGmailSyncLease(
        fixture.googleAccountId,
        60_000,
      );

      expect(firstLease).not.toBeNull();

      if (!firstLease) {
        throw new Error("Expected first lease to be acquired");
      }

      // 2. Another worker must not acquire an active lease.
      const competingLease = await acquireGmailSyncLease(
        fixture.googleAccountId,
        60_000,
      );

      expect(competingLease).toBeNull();

      // 3. Simulate lease expiry directly in PostgreSQL.
      await db
        .update(syncStates)
        .set({
          leaseExpiresAt: new Date(Date.now() - 1_000),
        })
        .where(eq(syncStates.id, firstLease.state.id));

      // 4. The expired owner must not renew, complete, or fail the sync.
      const renewed = await renewGmailSyncLease(
        firstLease.state.id,
        firstLease.leaseToken,
        60_000,
      );

      const completed = await completeGmailSync(
        firstLease.state.id,
        firstLease.leaseToken,
      );

      const failed = await failGmailSync(
        firstLease.state.id,
        firstLease.leaseToken,
        "STALE_WORKER",
      );

      expect(renewed).toBeNull();
      expect(completed).toBeNull();
      expect(failed).toBeNull();

      // 5. A new worker can acquire the expired lease.
      const secondLease = await acquireGmailSyncLease(
        fixture.googleAccountId,
        60_000,
      );

      expect(secondLease).not.toBeNull();

      if (!secondLease) {
        throw new Error("Expected second lease to be acquired");
      }

      expect(secondLease.leaseToken).not.toBe(firstLease.leaseToken);

      // 6. The old token cannot modify the new worker's lease either.
      expect(
        await renewGmailSyncLease(
          secondLease.state.id,
          firstLease.leaseToken,
          60_000,
        ),
      ).toBeNull();

      expect(
        await completeGmailSync(secondLease.state.id, firstLease.leaseToken),
      ).toBeNull();

      expect(
        await failGmailSync(
          secondLease.state.id,
          firstLease.leaseToken,
          "STALE_WORKER",
        ),
      ).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  });

  it("marks interrupted Gmail sync runs as failed during recovery", async () => {
    const fixture = await createEmailFixture();

    try {
      // Acquire the mailbox lease before creating a sync run.
      const lease = await acquireGmailSyncLease(
        fixture.googleAccountId,
        60_000,
      );

      expect(lease).not.toBeNull();

      if (!lease) {
        throw new Error("Expected Gmail sync lease");
      }

      // Simulate a worker that started a run but crashed.
      const [staleRun] = await db
        .insert(syncRuns)
        .values({
          googleAccountId: fixture.googleAccountId,
          resourceType: "gmail",
          resourceKey: "mailbox",
          status: "running",
        })
        .returning();

      expect(staleRun).toBeDefined();

      const recovered = await recoverStaleGmailSyncRuns(
        fixture.googleAccountId,
      );

      expect(recovered).toHaveLength(1);
      expect(recovered[0].id).toBe(staleRun.id);

      const [updatedRun] = await db
        .select()
        .from(syncRuns)
        .where(eq(syncRuns.id, staleRun.id));

      expect(updatedRun.status).toBe("failed");
      expect(updatedRun.errorCode).toBe("GMAIL_SYNC_INTERRUPTED");
      expect(updatedRun.finishedAt).toBeInstanceOf(Date);
    } finally {
      await fixture.cleanup();
    }
  });
});
