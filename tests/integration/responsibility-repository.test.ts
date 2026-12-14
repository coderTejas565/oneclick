import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "@/db/db";
import { responsibilities } from "@/db/responsibility-schema";
import { createEmailFixture } from "@/tests/helpers/email-fixture";
import {
  completeResponsibility,
  deferResponsibility,
  dismissResponsibility,
  getActionableResponsibilities,
  restoreResponsibility,
} from "@/db/repositories/responsibility.repository";

async function createResponsibility(
  userId: string,
  googleAccountId: string,
  overrides: Partial<typeof responsibilities.$inferInsert> = {},
) {
  const [responsibility] = await db
    .insert(responsibilities)
    .values({
      userId,
      googleAccountId,
      title: "Review project proposal",
      description: "Review the proposal and share feedback.",
      ownerType: "user",
      ownerName: null,
      priority: "medium",
      deadlineType: "none",
      ...overrides,
    })
    .returning();

  if (!responsibility) {
    throw new Error("Failed to create test responsibility");
  }

  return responsibility;
}

describe("getActionableResponsibilities", () => {
  it("returns open responsibilities owned by the user", async () => {
    const fixture = await createEmailFixture();

    try {
      await createResponsibility(fixture.userId, fixture.googleAccountId);

      const result = await getActionableResponsibilities(fixture.userId);

      expect(result).toHaveLength(1);
      expect(result[0]?.responsibility.title).toBe("Review project proposal");
      expect(result[0]?.responsibility.status).toBe("open");
      expect(result[0]?.responsibility.ownerType).toBe("user");
    } finally {
      await fixture.cleanup();
    }
  });

  it("excludes completed, dismissed, deferred, and superseded responsibilities", async () => {
    const fixture = await createEmailFixture();

    try {
      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Open responsibility",
      });

      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Completed responsibility",
        status: "completed",
        completedAt: new Date(),
      });

      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Dismissed responsibility",
        status: "dismissed",
        dismissedAt: new Date(),
      });

      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Deferred responsibility",
        status: "deferred",
        deferredUntil: new Date(Date.now() + 86_400_000),
      });

      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Superseded responsibility",
        status: "superseded",
      });

      const result = await getActionableResponsibilities(fixture.userId);

      expect(result).toHaveLength(1);
      expect(result[0]?.responsibility.title).toBe("Open responsibility");
    } finally {
      await fixture.cleanup();
    }
  });

  it("excludes responsibilities owned by other or unclear", async () => {
    const fixture = await createEmailFixture();

    try {
      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "My responsibility",
        ownerType: "user",
      });

      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Someone else's responsibility",
        ownerType: "other",
        ownerName: "Alex",
      });

      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        title: "Unclear responsibility",
        ownerType: "unclear",
      });

      const result = await getActionableResponsibilities(fixture.userId);

      expect(result).toHaveLength(1);
      expect(result[0]?.responsibility.title).toBe("My responsibility");
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not return another user's responsibilities", async () => {
    const firstFixture = await createEmailFixture();
    const secondFixture = await createEmailFixture();

    try {
      await createResponsibility(
        firstFixture.userId,
        firstFixture.googleAccountId,
        { title: "First user's responsibility" },
      );

      await createResponsibility(
        secondFixture.userId,
        secondFixture.googleAccountId,
        { title: "Second user's responsibility" },
      );

      const result = await getActionableResponsibilities(firstFixture.userId);

      expect(result).toHaveLength(1);
      expect(result[0]?.responsibility.title).toBe(
        "First user's responsibility",
      );
    } finally {
      await firstFixture.cleanup();
      await secondFixture.cleanup();
    }
  });

  it("returns a responsibility even when its source email is unavailable", async () => {
    const fixture = await createEmailFixture();

    try {
      await createResponsibility(fixture.userId, fixture.googleAccountId, {
        emailId: null,
        sourceSubject: "Original project proposal",
        sourceSender: "sender@example.com",
      });

      const result = await getActionableResponsibilities(fixture.userId);

      expect(result).toHaveLength(1);
      expect(result[0]?.responsibility.title).toBe("Review project proposal");
      expect(result[0]?.sourceEmail).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  });

  describe("responsibility lifecycle operations", () => {
    it("completes an open responsibility", async () => {
      const fixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        const result = await completeResponsibility(
          responsibility.id,
          fixture.userId,
        );

        expect(result?.status).toBe("completed");
        expect(result?.completedAt).toBeInstanceOf(Date);
        expect(result?.dismissedAt).toBeNull();
        expect(result?.deferredUntil).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    });

    it("dismisses an open responsibility", async () => {
      const fixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        const result = await dismissResponsibility(
          responsibility.id,
          fixture.userId,
        );

        expect(result?.status).toBe("dismissed");
        expect(result?.dismissedAt).toBeInstanceOf(Date);
        expect(result?.completedAt).toBeNull();
        expect(result?.deferredUntil).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    });

    it("defers an open responsibility until the specified date", async () => {
      const fixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        const deferredUntil = new Date(Date.now() + 86_400_000);

        const result = await deferResponsibility(
          responsibility.id,
          fixture.userId,
          deferredUntil,
        );

        expect(result?.status).toBe("deferred");
        expect(result?.deferredUntil?.getTime()).toBe(deferredUntil.getTime());
        expect(result?.completedAt).toBeNull();
        expect(result?.dismissedAt).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    });

    it("restores completed, dismissed, and deferred responsibilities", async () => {
      const fixture = await createEmailFixture();

      try {
        const completed = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
          {
            status: "completed",
            completedAt: new Date(),
          },
        );

        const dismissed = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
          {
            status: "dismissed",
            dismissedAt: new Date(),
          },
        );

        const deferred = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
          {
            status: "deferred",
            deferredUntil: new Date(Date.now() + 86_400_000),
          },
        );

        for (const responsibility of [completed, dismissed, deferred]) {
          const result = await restoreResponsibility(
            responsibility.id,
            fixture.userId,
          );

          expect(result?.status).toBe("open");
          expect(result?.completedAt).toBeNull();
          expect(result?.dismissedAt).toBeNull();
          expect(result?.deferredUntil).toBeNull();
        }
      } finally {
        await fixture.cleanup();
      }
    });

    it("rejects invalid lifecycle transitions", async () => {
      const fixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        // Complete the responsibility.
        const completed = await completeResponsibility(
          responsibility.id,
          fixture.userId,
        );

        expect(completed?.status).toBe("completed");

        // A completed responsibility cannot be completed again.
        const repeatedCompletion = await completeResponsibility(
          responsibility.id,
          fixture.userId,
        );

        // A completed responsibility cannot be dismissed directly.
        const invalidDismiss = await dismissResponsibility(
          responsibility.id,
          fixture.userId,
        );

        // A completed responsibility cannot be deferred directly.
        const invalidDefer = await deferResponsibility(
          responsibility.id,
          fixture.userId,
          new Date(Date.now() + 86_400_000),
        );

        // Create a separate open responsibility.
        const openResponsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        // An already-open responsibility cannot be restored.
        const invalidRestore = await restoreResponsibility(
          openResponsibility.id,
          fixture.userId,
        );

        expect(repeatedCompletion).toBeNull();
        expect(invalidDismiss).toBeNull();
        expect(invalidDefer).toBeNull();
        expect(invalidRestore).toBeNull();
      } finally {
        await fixture.cleanup();
      }
    });

    it("does not allow another user to modify a responsibility", async () => {
      const ownerFixture = await createEmailFixture();
      const otherFixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          ownerFixture.userId,
          ownerFixture.googleAccountId,
        );

        const result = await completeResponsibility(
          responsibility.id,
          otherFixture.userId,
        );

        expect(result).toBeNull();

        // Verify the original responsibility remains unchanged.
        const [stored] = await db
          .select()
          .from(responsibilities)
          .where(eq(responsibilities.id, responsibility.id));

        expect(stored?.status).toBe("open");
      } finally {
        await ownerFixture.cleanup();
        await otherFixture.cleanup();
      }
    });

    it("rejects invalid or past defer dates", async () => {
      const fixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        await expect(
          deferResponsibility(
            responsibility.id,
            fixture.userId,
            new Date("invalid"),
          ),
        ).rejects.toThrow("Deferred date must be in the future");

        await expect(
          deferResponsibility(
            responsibility.id,
            fixture.userId,
            new Date(Date.now() - 60_000),
          ),
        ).rejects.toThrow("Deferred date must be in the future");
      } finally {
        await fixture.cleanup();
      }
    });

    it("allows only one concurrent lifecycle transition", async () => {
      const fixture = await createEmailFixture();

      try {
        const responsibility = await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
        );

        const [completed, dismissed] = await Promise.all([
          completeResponsibility(responsibility.id, fixture.userId),
          dismissResponsibility(responsibility.id, fixture.userId),
        ]);

        // Exactly one conditional UPDATE should succeed.
        expect([completed, dismissed].filter(Boolean)).toHaveLength(1);

        const [stored] = await db
          .select()
          .from(responsibilities)
          .where(eq(responsibilities.id, responsibility.id));

        expect(["completed", "dismissed"]).toContain(stored?.status);
      } finally {
        await fixture.cleanup();
      }
    });
  });
});
