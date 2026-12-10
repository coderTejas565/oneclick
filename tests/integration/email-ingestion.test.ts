import { afterAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";

import { db, pool } from "@/db/db";
import { emailThreads, emails } from "@/db/email-schema";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { outboxEvents } from "@/db/outbox-schema";

import { ingestEmail } from "@/db/repositories/email-ingestion.repository";
import { createEmailFixture } from "../helpers/email-fixture";

afterAll(async () => {
  await pool.end();
});

function buildEmailInput(googleAccountId: string, suffix: string) {
  return {
    googleAccountId,
    providerThreadId: `thread-${suffix}`,
    providerMessageId: `message-${suffix}`,

    fromAddress: {
      name: "Test Sender",
      email: "sender@example.com",
    },

    subject: "Integration test email",
    snippet: "Testing reliable email ingestion",
    bodyText: "This is the original email body.",
    receivedAt: new Date(),

    labels: ["INBOX"],
    isUnread: true,
    isStarred: false,
    hasAttachments: false,
  };
}

describe("Email ingestion repository", () => {
  it("persists an email, analysis run and outbox event atomically", async () => {
    const fixture = await createEmailFixture();

    try {
      const input = buildEmailInput(fixture.googleAccountId, "success");

      const result = await ingestEmail(input);

      const analyses = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.emailId, result.id));

      const threads = await db
        .select()
        .from(emailThreads)
        .where(
          and(
            eq(emailThreads.googleAccountId, fixture.googleAccountId),
            eq(emailThreads.providerThreadId, input.providerThreadId),
          ),
        );

      const matchingEvents = await db
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.eventName, "email.analysis.requested"),
            sql`${outboxEvents.payload}->>'emailId' = ${result.id}`,
            sql`${outboxEvents.payload}->>'googleAccountId' = ${fixture.googleAccountId}`,
          ),
        );

      expect(result.providerMessageId).toBe(input.providerMessageId);
      expect(result.bodyText).toBe(input.bodyText);

      expect(analyses).toHaveLength(1);
      expect(analyses[0].runNumber).toBe(1);
      expect(analyses[0].status).toBe("queued");

      expect(threads).toHaveLength(1);
      expect(threads[0].messageCount).toBe(1);

      expect(matchingEvents).toHaveLength(1);
      expect(matchingEvents[0].eventName).toBe("email.analysis.requested");
    } finally {
      await fixture.cleanup();
    }
  });

  it("rolls back thread creation when email insertion fails", async () => {
    const fixture = await createEmailFixture();

    try {
      const input = buildEmailInput(fixture.googleAccountId, "rollback");

      const invalidInput = {
        ...input,
        providerMessageId: null,
      } as unknown as Parameters<typeof ingestEmail>[0];

      await expect(ingestEmail(invalidInput)).rejects.toThrow();

      const storedEmails = await db
        .select()
        .from(emails)
        .where(eq(emails.googleAccountId, fixture.googleAccountId));

      const threads = await db
        .select()
        .from(emailThreads)
        .where(eq(emailThreads.googleAccountId, fixture.googleAccountId));

      const analyses = await db
        .select({
          id: emailAnalyses.id,
        })
        .from(emailAnalyses)
        .innerJoin(emails, eq(emailAnalyses.emailId, emails.id))
        .where(eq(emails.googleAccountId, fixture.googleAccountId));

      expect(storedEmails).toHaveLength(0);
      expect(threads).toHaveLength(0);
      expect(analyses).toHaveLength(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it("preserves latest thread metadata when an older email arrives later", async () => {
    const fixture = await createEmailFixture();

    try {
      const newerDate = new Date("2026-12-05T10:00:00Z");
      const olderDate = new Date("2026-12-04T10:00:00Z");

      const newerInput = {
        ...buildEmailInput(fixture.googleAccountId, "newer"),
        providerThreadId: "shared-thread",
        subject: "Latest subject",
        snippet: "Latest snippet",
        receivedAt: newerDate,
      };

      const olderInput = {
        ...buildEmailInput(fixture.googleAccountId, "older"),
        providerThreadId: "shared-thread",
        subject: "Older subject",
        snippet: "Older snippet",
        receivedAt: olderDate,
      };

      await ingestEmail(newerInput);
      await ingestEmail(olderInput);

      const [thread] = await db
        .select()
        .from(emailThreads)
        .where(
          and(
            eq(emailThreads.googleAccountId, fixture.googleAccountId),
            eq(emailThreads.providerThreadId, "shared-thread"),
          ),
        );

      expect(thread.subject).toBe("Latest subject");
      expect(thread.snippet).toBe("Latest snippet");
      expect(thread.latestMessageAt?.getTime()).toBe(newerDate.getTime());
      expect(thread.messageCount).toBe(2);
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not create duplicate records when the same email is ingested twice", async () => {
    const fixture = await createEmailFixture();

    try {
      const input = buildEmailInput(fixture.googleAccountId, "duplicate");

      const first = await ingestEmail(input);
      const second = await ingestEmail(input);

      const storedEmails = await db
        .select()
        .from(emails)
        .where(eq(emails.googleAccountId, fixture.googleAccountId));

      const analyses = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.emailId, first.id));

      const threads = await db
        .select()
        .from(emailThreads)
        .where(eq(emailThreads.googleAccountId, fixture.googleAccountId));

      expect(second.id).toBe(first.id);
      expect(storedEmails).toHaveLength(1);
      expect(analyses).toHaveLength(1);
      expect(threads).toHaveLength(1);
      expect(threads[0].messageCount).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it("handles concurrent duplicate ingestion without creating duplicate records", async () => {
    const fixture = await createEmailFixture();

    try {
      const input = buildEmailInput(fixture.googleAccountId, "concurrent");

      const results = await Promise.all([
        ingestEmail(input),
        ingestEmail(input),
        ingestEmail(input),
      ]);

      const uniqueEmailIds = new Set(results.map((result) => result.id));

      const storedEmails = await db
        .select()
        .from(emails)
        .where(eq(emails.googleAccountId, fixture.googleAccountId));

      const analyses = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.emailId, results[0].id));

      const threads = await db
        .select()
        .from(emailThreads)
        .where(eq(emailThreads.googleAccountId, fixture.googleAccountId));

      expect(uniqueEmailIds.size).toBe(1);
      expect(storedEmails).toHaveLength(1);
      expect(analyses).toHaveLength(1);
      expect(threads).toHaveLength(1);
      expect(threads[0].messageCount).toBe(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it("correctly increments thread count for concurrent messages", async () => {
    const fixture = await createEmailFixture();

    try {
      const firstInput = {
        ...buildEmailInput(fixture.googleAccountId, "concurrent-first"),
        providerThreadId: "shared-concurrent-thread",
        receivedAt: new Date("2026-12-05T10:00:00Z"),
      };

      const secondInput = {
        ...buildEmailInput(fixture.googleAccountId, "concurrent-second"),
        providerThreadId: "shared-concurrent-thread",
        receivedAt: new Date("2026-12-05T11:00:00Z"),
      };

      const results = await Promise.all([
        ingestEmail(firstInput),
        ingestEmail(secondInput),
      ]);

      const [thread] = await db
        .select()
        .from(emailThreads)
        .where(
          and(
            eq(emailThreads.googleAccountId, fixture.googleAccountId),
            eq(emailThreads.providerThreadId, "shared-concurrent-thread"),
          ),
        );

      expect(results).toHaveLength(2);
      expect(new Set(results.map((result) => result.id)).size).toBe(2);
      expect(thread.messageCount).toBe(2);
    } finally {
      await fixture.cleanup();
    }
  });
});
