import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db/db";
import { emailThreads, emails } from "@/db/email-schema";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { googleAccounts } from "@/db/google-account-schema";
import { responsibilities } from "@/db/responsibility-schema";
import { suggestedActions } from "@/db/suggested-action-schema";
import { getOverviewSnapshot } from "@/db/repositories/overview.repository";
import { createEmailFixture } from "@/tests/helpers/email-fixture";

async function createEmail(
  googleAccountId: string,
  overrides: Partial<typeof emails.$inferInsert> = {},
) {
  const receivedAt = overrides.receivedAt ?? new Date();

  const [thread] = await db
    .insert(emailThreads)
    .values({
      googleAccountId,
      providerThreadId: `thread-${crypto.randomUUID()}`,
      subject: "Test email",
      snippet: "Test email snippet",
      latestMessageAt: receivedAt,
      messageCount: 1,
    })
    .returning({ id: emailThreads.id });

  if (!thread) {
    throw new Error("Failed to create test email thread");
  }

  const [email] = await db
    .insert(emails)
    .values({
      googleAccountId,
      threadId: thread.id,
      providerMessageId: `message-${crypto.randomUUID()}`,
      fromAddress: { email: "sender@example.com" },
      subject: "Test email",
      snippet: "Test email snippet",
      bodyText: "Test email body",
      receivedAt,
      ...overrides,
    })
    .returning();

  if (!email) {
    throw new Error("Failed to create test email");
  }

  return email;
}

async function createAnalysis(
  emailId: string,
  overrides: Partial<typeof emailAnalyses.$inferInsert> = {},
) {
  const [analysis] = await db
    .insert(emailAnalyses)
    .values({
      emailId,
      runNumber: 1,
      status: "succeeded",
      isCurrent: true,
      category: "Hiring",
      priority: "medium",
      summary: "Test analysis summary",
      modelProvider: "google",
      modelName: "gemini-test",
      promptVersion: "test-v1",
      startedAt: new Date(),
      completedAt: new Date(),
      ...overrides,
    })
    .returning();

  if (!analysis) {
    throw new Error("Failed to create test analysis");
  }

  return analysis;
}

async function createResponsibility(
  userId: string,
  googleAccountId: string,
  emailId: string,
  overrides: Partial<typeof responsibilities.$inferInsert> = {},
) {
  const [responsibility] = await db
    .insert(responsibilities)
    .values({
      userId,
      googleAccountId,
      emailId,
      title: "Review project proposal",
      description: "Review and share feedback",
      ownerType: "user",
      priority: "high",
      deadlineType: "none",
      ...overrides,
    })
    .returning();

  if (!responsibility) {
    throw new Error("Failed to create test responsibility");
  }

  return responsibility;
}

async function createSuggestion(
  userId: string,
  googleAccountId: string,
  emailId: string,
  analysisId: string,
  suggestionIndex = 0,
) {
  const [suggestion] = await db
    .insert(suggestedActions)
    .values({
      userId,
      googleAccountId,
      emailId,
      analysisId,
      suggestionIndex,
      type: "draft_reply",
      title: "Draft a reply",
      reason: "A response may be useful",
      proposal: {
        version: 1,
        type: "draft_reply",
        body: "Thank you for your email.",
      },
    })
    .returning();

  if (!suggestion) {
    throw new Error("Failed to create test suggestion");
  }

  return suggestion;
}

describe("getOverviewSnapshot", () => {
  it("returns previews and accurate counts independently of preview limits", async () => {
    const fixture = await createEmailFixture();

    try {
      for (let index = 0; index < 6; index++) {
        const email = await createEmail(fixture.googleAccountId, {
          subject: `Email ${index}`,
        });

        const analysis = await createAnalysis(email.id);

        await createResponsibility(
          fixture.userId,
          fixture.googleAccountId,
          email.id,
          { title: `Responsibility ${index}` },
        );

        await createSuggestion(
          fixture.userId,
          fixture.googleAccountId,
          email.id,
          analysis.id,
        );
      }

      const snapshot = await getOverviewSnapshot(fixture.userId);

      expect(snapshot.openResponsibilities).toHaveLength(5);
      expect(snapshot.pendingSuggestions).toHaveLength(5);
      expect(snapshot.recentEmails).toHaveLength(5);

      expect(snapshot.counts.openResponsibilities).toBe(6);
      expect(snapshot.counts.pendingSuggestions).toBe(6);
      expect(snapshot.counts.succeeded).toBe(6);
    } finally {
      await fixture.cleanup();
    }
  });

  it("includes disconnected accounts but excludes another user's data", async () => {
    const fixture = await createEmailFixture();
    const otherFixture = await createEmailFixture();

    try {
      const uniqueId = crypto.randomUUID();

      const [secondAccount] = await db
        .insert(googleAccounts)
        .values({
          userId: fixture.userId,
          googleSubject: `second-google-${uniqueId}`,
          email: `second-google-${uniqueId}@example.com`,
        })
        .returning({ id: googleAccounts.id });

      if (!secondAccount) {
        throw new Error("Failed to create second Google account");
      }

      await db
        .update(googleAccounts)
        .set({
          status: "disconnected",
          disconnectedAt: new Date(),
        })
        .where(eq(googleAccounts.id, secondAccount.id));

      await createEmail(fixture.googleAccountId, {
        subject: "First account email",
      });

      await createEmail(secondAccount.id, {
        subject: "Disconnected account email",
      });

      await createEmail(otherFixture.googleAccountId, {
        subject: "Another user's email",
      });

      const snapshot = await getOverviewSnapshot(fixture.userId);

      expect(snapshot.recentEmails).toHaveLength(2);

      const subjects = snapshot.recentEmails.map((item) => item.email.subject);

      expect(subjects).toContain("First account email");
      expect(subjects).toContain("Disconnected account email");
      expect(subjects).not.toContain("Another user's email");
    } finally {
      await fixture.cleanup();
      await otherFixture.cleanup();
    }
  });

  it("excludes soft-deleted emails from activity and suggestions but preserves responsibilities", async () => {
    const fixture = await createEmailFixture();

    try {
      const email = await createEmail(fixture.googleAccountId);
      const analysis = await createAnalysis(email.id);

      await createSuggestion(
        fixture.userId,
        fixture.googleAccountId,
        email.id,
        analysis.id,
      );

      await createResponsibility(
        fixture.userId,
        fixture.googleAccountId,
        email.id,
      );

      await db
        .update(emails)
        .set({ deletedAt: new Date() })
        .where(eq(emails.id, email.id));

      const snapshot = await getOverviewSnapshot(fixture.userId);

      expect(snapshot.recentEmails).toHaveLength(0);
      expect(snapshot.pendingSuggestions).toHaveLength(0);
      expect(snapshot.counts.pendingSuggestions).toBe(0);

      expect(snapshot.openResponsibilities).toHaveLength(1);
      expect(snapshot.openResponsibilities[0]?.sourceEmail).toBeNull();

      expect(snapshot.counts.openResponsibilities).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it("counts the latest analysis run while preserving the previous successful summary", async () => {
    const fixture = await createEmailFixture();

    try {
      const email = await createEmail(fixture.googleAccountId);

      await createAnalysis(email.id, {
        runNumber: 1,
        status: "succeeded",
        isCurrent: true,
        summary: "Previous successful summary",
      });

      await createAnalysis(email.id, {
        runNumber: 2,
        status: "failed",
        isCurrent: false,
        summary: null,
        errorCode: "PROVIDER_ERROR",
      });

      const snapshot = await getOverviewSnapshot(fixture.userId);

      expect(snapshot.counts.failed).toBe(1);
      expect(snapshot.counts.succeeded).toBe(0);

      expect(snapshot.recentEmails[0]?.currentAnalysis?.summary).toBe(
        "Previous successful summary",
      );
    } finally {
      await fixture.cleanup();
    }
  });
});
