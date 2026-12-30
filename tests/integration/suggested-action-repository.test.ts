import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/db/db";
import { pendingActions } from "@/db/action-schema";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { emailThreads, emails } from "@/db/email-schema";
import { suggestedActions } from "@/db/suggested-action-schema";
import {
  getPendingSuggestedActions,
  getSuggestedActionById,
  prepareSuggestedReply,
} from "@/db/repositories/suggested-action.repository";

import { createEmailFixture } from "../helpers/email-fixture";

async function createSuggestedActionFixture() {
  const fixture = await createEmailFixture();

  try {
    const [thread] = await db
      .insert(emailThreads)
      .values({
        googleAccountId: fixture.googleAccountId,
        providerThreadId: `thread-${randomUUID()}`,
        subject: "Partnership proposal",
        latestMessageAt: new Date(),
      })
      .returning();

    const [email] = await db
      .insert(emails)
      .values({
        googleAccountId: fixture.googleAccountId,
        threadId: thread.id,
        providerMessageId: `message-${randomUUID()}`,
        fromAddress: {
          name: "Alex",
          email: "alex@example.com",
        },
        subject: "Partnership proposal",
        bodyText: "Please review our proposal.",
        receivedAt: new Date(),
      })
      .returning();

    const [analysis] = await db
      .insert(emailAnalyses)
      .values({
        emailId: email.id,
        runNumber: 1,
        status: "succeeded",
        modelProvider: "google",
        modelName: "gemini-3.8-flash",
        promptVersion: "email-analysis-v1",
        isCurrent: true,
      })
      .returning();

    const [suggestion] = await db
      .insert(suggestedActions)
      .values({
        userId: fixture.userId,
        googleAccountId: fixture.googleAccountId,
        emailId: email.id,
        analysisId: analysis.id,
        suggestionIndex: 0,
        type: "draft_reply",
        title: "Reply to partnership proposal",
        reason: "The sender requested a response.",
        proposal: {
          version: 1,
          type: "draft_reply",
          body: "Thank you for sharing your proposal.",
        },
      })
      .returning();

    return {
      ...fixture,
      email,
      suggestion,
    };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}

describe("Suggested action repository", () => {
  it("returns only pending suggestions belonging to the user", async () => {
    const first = await createSuggestedActionFixture();
    const second = await createSuggestedActionFixture();

    try {
      const results = await getPendingSuggestedActions(first.userId);

      expect(results).toHaveLength(1);
      expect(results[0].suggestion.id).toBe(first.suggestion.id);
      expect(results[0].sourceEmail.id).toBe(first.email.id);
      expect(results[0].sourceThread.providerThreadId).toBeTruthy();
    } finally {
      await Promise.all([first.cleanup(), second.cleanup()]);
    }
  });

  it("returns null when a suggestion belongs to another user", async () => {
    const first = await createSuggestedActionFixture();
    const second = await createSuggestedActionFixture();

    try {
      const result = await getSuggestedActionById(
        second.suggestion.id,
        first.userId,
      );

      expect(result).toBeNull();
    } finally {
      await Promise.all([first.cleanup(), second.cleanup()]);
    }
  });

  it("returns the suggestion and trusted source email metadata", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      const result = await getSuggestedActionById(
        fixture.suggestion.id,
        fixture.userId,
      );

      expect(result).toMatchObject({
        suggestion: {
          id: fixture.suggestion.id,
          type: "draft_reply",
          status: "pending",
        },
        sourceEmail: {
          id: fixture.email.id,
          providerMessageId: fixture.email.providerMessageId,
          fromAddress: {
            email: "alex@example.com",
          },
        },
      });
    } finally {
      await fixture.cleanup();
    }
  });

  it("prepares a reply using Reply-To and preserves the original AI draft", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      await db
        .update(emails)
        .set({
          replyToAddresses: [{ name: "Support", email: "support@example.com" }],
        })
        .where(eq(emails.id, fixture.email.id));

      const result = await prepareSuggestedReply({
        suggestionId: fixture.suggestion.id,
        userId: fixture.userId,
        body: "My edited reply.",
      });

      expect(result.created).toBe(true);

      expect(result.pendingAction).toMatchObject({
        actionType: "send_email_reply",
        source: "ai",
        status: "pending_approval",
        payload: {
          to: {
            name: "Support",
            email: "support@example.com",
          },
          body: "My edited reply.",
        },
        originalPayload: {
          body: "Thank you for sharing your proposal.",
        },
      });

      const [updatedSuggestion] = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.id, fixture.suggestion.id));

      expect(updatedSuggestion.status).toBe("prepared");
      expect(updatedSuggestion.pendingActionId).toBe(result.pendingAction.id);
    } finally {
      await fixture.cleanup();
    }
  });

  it("falls back to the original sender when Reply-To is absent", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      const result = await prepareSuggestedReply({
        suggestionId: fixture.suggestion.id,
        userId: fixture.userId,
        body: "Thanks for reaching out.",
      });

      expect(result.created).toBe(true);

      expect(result.pendingAction.payload).toMatchObject({
        to: {
          email: "alex@example.com",
        },
      });
    } finally {
      await fixture.cleanup();
    }
  });

  it("returns the existing action for an identical retry", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      const input = {
        suggestionId: fixture.suggestion.id,
        userId: fixture.userId,
        body: "Thanks for reaching out.",
      };

      const first = await prepareSuggestedReply(input);
      const second = await prepareSuggestedReply(input);

      expect(first.created).toBe(true);
      expect(second.created).toBe(false);
      expect(second.pendingAction.id).toBe(first.pendingAction.id);

      const actions = await db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.userId, fixture.userId));

      expect(actions).toHaveLength(1);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects preparation when another user owns the suggestion", async () => {
    const fixture = await createSuggestedActionFixture();
    const otherUser = await createEmailFixture();

    try {
      await expect(
        prepareSuggestedReply({
          suggestionId: fixture.suggestion.id,
          userId: otherUser.userId,
          body: "Unauthorized reply.",
        }),
      ).rejects.toMatchObject({
        statusCode: 404,
      });
    } finally {
      await Promise.all([fixture.cleanup(), otherUser.cleanup()]);
    }
  });

  it("rejects a different reply body after preparation", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      const input = {
        suggestionId: fixture.suggestion.id,
        userId: fixture.userId,
        body: "First reply.",
      };

      await prepareSuggestedReply(input);

      await expect(
        prepareSuggestedReply({
          ...input,
          body: "Different reply.",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
      });
    } finally {
      await fixture.cleanup();
    }
  });

  it("creates only one pending action for concurrent preparation requests", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      const input = {
        suggestionId: fixture.suggestion.id,
        userId: fixture.userId,
        body: "Thanks for reaching out.",
      };

      const [first, second] = await Promise.all([
        prepareSuggestedReply(input),
        prepareSuggestedReply(input),
      ]);

      expect(first.pendingAction.id).toBe(second.pendingAction.id);

      // Exactly one concurrent request should create the action.
      expect([first.created, second.created].filter(Boolean)).toHaveLength(1);

      const actions = await db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.userId, fixture.userId));

      expect(actions).toHaveLength(1);

      const [updatedSuggestion] = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.id, fixture.suggestion.id));

      expect(updatedSuggestion.status).toBe("prepared");
      expect(updatedSuggestion.pendingActionId).toBe(first.pendingAction.id);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects preparing a meeting suggestion as an email reply", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      await db
        .update(suggestedActions)
        .set({
          type: "schedule_meeting",
          proposal: {
            version: 1,
            type: "schedule_meeting",
            summary: "Discuss partnership",
            description: null,
            proposedTimeText: "Next Monday",
            location: null,
          },
        })
        .where(eq(suggestedActions.id, fixture.suggestion.id));

      await expect(
        prepareSuggestedReply({
          suggestionId: fixture.suggestion.id,
          userId: fixture.userId,
          body: "Hello.",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
      });

      const actions = await db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.userId, fixture.userId));

      expect(actions).toHaveLength(0);
    } finally {
      await fixture.cleanup();
    }
  });
  it("rejects preparation when the source email is deleted", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      await db
        .update(emails)
        .set({ deletedAt: new Date() })
        .where(eq(emails.id, fixture.email.id));

      await expect(
        prepareSuggestedReply({
          suggestionId: fixture.suggestion.id,
          userId: fixture.userId,
          body: "Hello.",
        }),
      ).rejects.toMatchObject({
        statusCode: 409,
      });

      const actions = await db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.userId, fixture.userId));

      expect(actions).toHaveLength(0);
    } finally {
      await fixture.cleanup();
    }
  });
  it("does not prepare a reply with malformed recipient metadata", async () => {
    const fixture = await createSuggestedActionFixture();

    try {
      await db
        .update(emails)
        .set({
          replyToAddresses: [{ name: "Invalid", email: "not-an-email" }],
        })
        .where(eq(emails.id, fixture.email.id));

      await expect(
        prepareSuggestedReply({
          suggestionId: fixture.suggestion.id,
          userId: fixture.userId,
          body: "Hello.",
        }),
      ).rejects.toThrow();

      const actions = await db
        .select()
        .from(pendingActions)
        .where(eq(pendingActions.userId, fixture.userId));

      expect(actions).toHaveLength(0);

      const [updatedSuggestion] = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.id, fixture.suggestion.id));

      expect(updatedSuggestion.status).toBe("pending");
      expect(updatedSuggestion.pendingActionId).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  });
});
