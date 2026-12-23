import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/db/db";
import { emailThreads, emails } from "@/db/email-schema";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { responsibilities } from "@/db/responsibility-schema";
import {
  claimEmailAnalysis,
  completeEmailAnalysis,
  failEmailAnalysis,
  releaseEmailAnalysisClaim,
} from "@/db/repositories/email-analysis.repository";
import { pendingActions } from "@/db/action-schema";

import { suggestedActions } from "@/db/suggested-action-schema";

import type {
  EmailAnalysis,
  ResponsibilityAnalysis,
} from "@/core/ai/schemas/email-analysis.schema";

import { createEmailFixture } from "../helpers/email-fixture";

async function createAnalysisFixture() {
  const fixture = await createEmailFixture();

  try {
    const [thread] = await db
      .insert(emailThreads)
      .values({
        googleAccountId: fixture.googleAccountId,
        providerThreadId: `thread-${randomUUID()}`,
        subject: "Project review",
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
        subject: "Project review",
        bodyText: "Please review the proposal.",
        receivedAt: new Date(),
      })
      .returning();

    const [analysis] = await db
      .insert(emailAnalyses)
      .values({
        emailId: email.id,
        runNumber: 1,
        status: "queued",
        modelProvider: "google",
        modelName: "gemini-3.8-flash",
        promptVersion: "email-analysis-v1",
      })
      .returning();

    return {
      ...fixture,
      email,
      analysis,
      cleanup: fixture.cleanup,
    };
  } catch (error) {
    await fixture.cleanup();
    throw error;
  }
}

function createAnalysisResult(
  items: ResponsibilityAnalysis[] = [],
  suggestedActions: EmailAnalysis["suggestedActions"] = [],
): EmailAnalysis {
  return {
    category: "Partnership",
    priority: "medium",
    summary: "Test email summary",
    confidence: 0.95,
    responsibilities: items,
    suggestedActions,
  };
}

function createResponsibilityInput(
  title: string,
  overrides: Partial<EmailAnalysis["responsibilities"][number]> = {},
): EmailAnalysis["responsibilities"][number] {
  return {
    title,
    description: "Review the requested item.",
    ownerType: "user",
    ownerName: null,
    priority: "medium",
    deadlineText: null,
    deadlineType: "none",
    deadlineAt: null,
    ...overrides,
  };
}

async function insertExistingResponsibility(
  input: Awaited<ReturnType<typeof createAnalysisFixture>>,
  values: {
    title: string;
    description: string;
    isUserEdited?: boolean;
    status?: "open" | "completed";
  },
) {
  return db
    .insert(responsibilities)
    .values({
      userId: input.userId,
      googleAccountId: input.googleAccountId,
      emailId: input.email.id,
      title: values.title,
      description: values.description,
      ownerType: "user",
      ownerName: null,
      priority: "medium",
      deadlineType: "none",
      isUserEdited: values.isUserEdited ?? false,
      status: values.status ?? "open",
      completedAt: values.status === "completed" ? new Date() : null,
    })
    .returning();
}

describe("Email analysis repository", () => {
  it("allows only one concurrent worker to claim an analysis", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const results = await Promise.all([
        claimEmailAnalysis(fixture.analysis.id),
        claimEmailAnalysis(fixture.analysis.id),
      ]);

      const successfulClaims = results.filter((result) => result !== null);

      expect(successfulClaims).toHaveLength(1);
      expect(results.filter((result) => result === null)).toHaveLength(1);

      expect(successfulClaims[0]?.claimToken).toBeTruthy();
      expect(successfulClaims[0]?.analysis.status).toBe("processing");
    } finally {
      await fixture.cleanup();
    }
  });

  it("allows another worker to reclaim an expired analysis lease", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const firstClaim = await claimEmailAnalysis(fixture.analysis.id, 60_000);

      expect(firstClaim).not.toBeNull();

      if (!firstClaim) {
        throw new Error("Expected first claim");
      }

      await db
        .update(emailAnalyses)
        .set({
          claimedUntil: new Date(Date.now() - 1_000),
        })
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      const secondClaim = await claimEmailAnalysis(fixture.analysis.id, 60_000);

      expect(secondClaim).not.toBeNull();

      if (!secondClaim) {
        throw new Error("Expected second claim");
      }

      expect(secondClaim.claimToken).not.toBe(firstClaim.claimToken);
      expect(secondClaim.analysis.status).toBe("processing");
    } finally {
      await fixture.cleanup();
    }
  });

  it("prevents an expired worker from completing an analysis after reclaim", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const firstClaim = await claimEmailAnalysis(fixture.analysis.id);

      if (!firstClaim) {
        throw new Error("Expected first claim");
      }

      await db
        .update(emailAnalyses)
        .set({
          claimedUntil: new Date(Date.now() - 1_000),
        })
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      const secondClaim = await claimEmailAnalysis(fixture.analysis.id);

      if (!secondClaim) {
        throw new Error("Expected second claim");
      }

      await expect(
        completeEmailAnalysis({
          analysisId: fixture.analysis.id,
          claimToken: firstClaim.claimToken,
          result: createAnalysisResult(),
        }),
      ).rejects.toThrow("Analysis claim is no longer valid");

      const [storedAnalysis] = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      expect(storedAnalysis.status).toBe("processing");
      expect(storedAnalysis.claimToken).toBe(secondClaim.claimToken);
      expect(storedAnalysis.isCurrent).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  it("persists suggested actions and links them to reconciled responsibilities", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      const suggestions: EmailAnalysis["suggestedActions"] = [
        {
          type: "draft_reply",
          title: "Reply to partnership proposal",
          reason: "The sender is requesting a response.",
          responsibilityIndex: 0,
          body: "Thank you for sharing the proposal. I will review it and get back to you.",
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
        {
          type: "schedule_meeting",
          title: "Schedule a discussion",
          reason: "The sender wants to discuss the proposal.",
          responsibilityIndex: 0,
          body: null,
          summary: "Discuss the partnership proposal",
          description: "Review the proposal and discuss next steps.",
          proposedTimeText: "Next Tuesday afternoon",
          location: null,
        },
        {
          type: "review",
          title: "Review partnership details",
          reason: "Some details need your attention.",
          responsibilityIndex: null,
          body: null,
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ];

      const responsibility = createResponsibilityInput("Review proposal");

      const result = createAnalysisResult([responsibility], suggestions);

      await completeEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: claim.claimToken,
        result,
      });

      const storedResponsibilities = await db
        .select()
        .from(responsibilities)
        .where(eq(responsibilities.emailId, fixture.email.id));

      expect(storedResponsibilities).toHaveLength(1);

      const storedActions = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.analysisId, fixture.analysis.id));

      expect(storedActions).toHaveLength(3);

      const orderedActions = storedActions.sort(
        (a, b) => a.suggestionIndex - b.suggestionIndex,
      );

      expect(orderedActions[0]).toMatchObject({
        suggestionIndex: 0,
        type: "draft_reply",
        title: suggestions[0].title,
        status: "pending",
        responsibilityId: storedResponsibilities[0].id,
        proposal: {
          version: 1,
          type: "draft_reply",
          body: suggestions[0].body,
        },
      });

      expect(orderedActions[1]).toMatchObject({
        suggestionIndex: 1,
        type: "schedule_meeting",
        status: "pending",
        responsibilityId: storedResponsibilities[0].id,
        proposal: {
          version: 1,
          type: "schedule_meeting",
          summary: "Discuss the partnership proposal",
          description: "Review the proposal and discuss next steps.",
          proposedTimeText: "Next Tuesday afternoon",
          location: null,
        },
      });

      expect(orderedActions[2]).toMatchObject({
        suggestionIndex: 2,
        type: "review",
        status: "pending",
        responsibilityId: null,
        proposal: {
          version: 1,
          type: "review",
        },
      });
    } finally {
      await fixture.cleanup();
    }
  });

  it("persists analysis and reconciles responsibilities atomically", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const [userEdited] = await insertExistingResponsibility(fixture, {
        title: "Review proposal",
        description: "My manually edited description.",
        isUserEdited: true,
      });

      const [completed] = await insertExistingResponsibility(fixture, {
        title: "Submit report",
        description: "Submit the final report.",
        status: "completed",
      });

      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      const newResponsibility = createResponsibilityInput("Prepare agenda");

      const result = createAnalysisResult([
        createResponsibilityInput("Review proposal", {
          description: "AI-generated replacement description.",
          priority: "high",
        }),
        createResponsibilityInput("Submit report", {
          description: "AI-generated completed task.",
        }),
        newResponsibility,
        { ...newResponsibility },
      ]);

      const completion = await completeEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: claim.claimToken,
        result,
      });

      expect(completion.status).toBe("succeeded");
      expect(completion.responsibilities).toEqual({
        created: 1,
        matched: 2,
        updated: 0,
      });

      const storedResponsibilities = await db
        .select()
        .from(responsibilities)
        .where(eq(responsibilities.emailId, fixture.email.id));

      expect(storedResponsibilities).toHaveLength(3);

      const storedUserEdited = storedResponsibilities.find(
        (item) => item.id === userEdited.id,
      );

      expect(storedUserEdited?.description).toBe(
        "My manually edited description.",
      );
      expect(storedUserEdited?.priority).toBe("medium");
      expect(storedUserEdited?.isUserEdited).toBe(true);
      expect(storedUserEdited?.lastSeenAnalysisId).toBe(fixture.analysis.id);

      const storedCompleted = storedResponsibilities.find(
        (item) => item.id === completed.id,
      );

      expect(storedCompleted?.status).toBe("completed");
      expect(storedCompleted?.completedAt).toBeInstanceOf(Date);
      expect(storedCompleted?.lastSeenAnalysisId).toBe(fixture.analysis.id);

      expect(
        storedResponsibilities.filter(
          (item) => item.title === "Prepare agenda",
        ),
      ).toHaveLength(1);

      const [storedAnalysis] = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      expect(storedAnalysis.status).toBe("succeeded");
      expect(storedAnalysis.isCurrent).toBe(true);
      expect(storedAnalysis.result).toEqual(result);
      expect(storedAnalysis.completedAt).toBeInstanceOf(Date);
      expect(storedAnalysis.claimToken).toBeNull();
      expect(storedAnalysis.claimedUntil).toBeNull();

      // A duplicate completion must not create another responsibility.
      await expect(
        completeEmailAnalysis({
          analysisId: fixture.analysis.id,
          claimToken: claim.claimToken,
          result,
        }),
      ).rejects.toThrow("Analysis claim is no longer valid");

      const finalResponsibilities = await db
        .select()
        .from(responsibilities)
        .where(eq(responsibilities.emailId, fixture.email.id));

      expect(finalResponsibilities).toHaveLength(3);
    } finally {
      await fixture.cleanup();
    }
  });

  it("maps duplicate AI responsibilities to the same persisted responsibility", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      const duplicateResponsibility = createResponsibilityInput(
        "Review partnership proposal",
      );

      const suggestions: EmailAnalysis["suggestedActions"] = [
        {
          type: "draft_reply",
          title: "Prepare response",
          reason: "A response is needed.",
          responsibilityIndex: 0,
          body: "Thank you for the proposal.",
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
        {
          type: "review",
          title: "Review proposal",
          reason: "The proposal needs attention.",
          responsibilityIndex: 1,
          body: null,
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ];

      const result = createAnalysisResult(
        [duplicateResponsibility, { ...duplicateResponsibility }],
        suggestions,
      );

      await completeEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: claim.claimToken,
        result,
      });

      const storedResponsibilities = await db
        .select()
        .from(responsibilities)
        .where(eq(responsibilities.emailId, fixture.email.id));

      expect(storedResponsibilities).toHaveLength(1);

      const storedActions = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.analysisId, fixture.analysis.id));

      expect(storedActions).toHaveLength(2);

      expect(storedActions[0].responsibilityId).toBe(
        storedResponsibilities[0].id,
      );

      expect(storedActions[1].responsibilityId).toBe(
        storedResponsibilities[0].id,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it("supersedes only pending suggestions when an email is reanalyzed", async () => {
    const fixture = await createAnalysisFixture();

    try {
      // First analysis generates three suggestions.
      const firstClaim = await claimEmailAnalysis(fixture.analysis.id);

      if (!firstClaim) {
        throw new Error("Expected first analysis claim");
      }

      const firstSuggestions: EmailAnalysis["suggestedActions"] = [
        {
          type: "draft_reply",
          title: "Prepare reply",
          reason: "A response is needed.",
          responsibilityIndex: null,
          body: "Thank you for sharing the proposal.",
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
        {
          type: "schedule_meeting",
          title: "Schedule discussion",
          reason: "A meeting was requested.",
          responsibilityIndex: null,
          body: null,
          summary: "Discuss the proposal",
          description: null,
          proposedTimeText: "Next Tuesday",
          location: null,
        },
        {
          type: "review",
          title: "Review details",
          reason: "Some details need attention.",
          responsibilityIndex: null,
          body: null,
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ];

      await completeEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: firstClaim.claimToken,
        result: createAnalysisResult([], firstSuggestions),
      });

      const firstStoredActions = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.analysisId, fixture.analysis.id));

      expect(firstStoredActions).toHaveLength(3);

      const preparedSuggestion = firstStoredActions.find(
        (item) => item.type === "draft_reply",
      );

      const pendingSuggestion = firstStoredActions.find(
        (item) => item.type === "schedule_meeting",
      );

      const dismissedSuggestion = firstStoredActions.find(
        (item) => item.type === "review",
      );

      if (!preparedSuggestion || !pendingSuggestion || !dismissedSuggestion) {
        throw new Error("Expected all three initial suggestions");
      }

      // Create a real pending action for the prepared suggestion.
      const [pendingAction] = await db
        .insert(pendingActions)
        .values({
          userId: fixture.userId,
          googleAccountId: fixture.googleAccountId,
          actionType: "send_email_reply",
          source: "ai",
          payload: {
            version: 1,
            body: "Thank you for sharing the proposal.",
          },
          originalPayload: {
            version: 1,
            body: "Thank you for sharing the proposal.",
          },
          idempotencyKey: `test-${randomUUID()}`,
        })
        .returning({
          id: pendingActions.id,
        });

      if (!pendingAction) {
        throw new Error("Expected pending action to be created");
      }

      // Simulate the prepared and dismissed user decisions.
      await db
        .update(suggestedActions)
        .set({
          status: "prepared",
          pendingActionId: pendingAction.id,
        })
        .where(eq(suggestedActions.id, preparedSuggestion.id));

      await db
        .update(suggestedActions)
        .set({
          status: "dismissed",
        })
        .where(eq(suggestedActions.id, dismissedSuggestion.id));

      // Create a second analysis run for the same email.
      const [secondAnalysis] = await db
        .insert(emailAnalyses)
        .values({
          emailId: fixture.email.id,
          runNumber: 2,
          status: "queued",
          modelProvider: "google",
          modelName: "gemini-3.8-flash",
          promptVersion: "email-analysis-v1",
        })
        .returning();

      if (!secondAnalysis) {
        throw new Error("Expected second analysis run");
      }

      const secondClaim = await claimEmailAnalysis(secondAnalysis.id);

      if (!secondClaim) {
        throw new Error("Expected second analysis claim");
      }

      const secondSuggestions: EmailAnalysis["suggestedActions"] = [
        {
          type: "review",
          title: "Review updated proposal",
          reason: "The latest email analysis requires review.",
          responsibilityIndex: null,
          body: null,
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ];

      await completeEmailAnalysis({
        analysisId: secondAnalysis.id,
        claimToken: secondClaim.claimToken,
        result: createAnalysisResult([], secondSuggestions),
      });

      // Verify previous suggestions and the new suggestion.
      const storedActions = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.emailId, fixture.email.id));

      const storedPrepared = storedActions.find(
        (item) => item.id === preparedSuggestion.id,
      );

      const storedPending = storedActions.find(
        (item) => item.id === pendingSuggestion.id,
      );

      const storedDismissed = storedActions.find(
        (item) => item.id === dismissedSuggestion.id,
      );

      const storedNew = storedActions.find(
        (item) => item.analysisId === secondAnalysis.id,
      );

      expect(storedPrepared?.status).toBe("prepared");
      expect(storedPrepared?.pendingActionId).toBe(pendingAction.id);

      expect(storedPending?.status).toBe("superseded");

      expect(storedDismissed?.status).toBe("dismissed");

      expect(storedNew).toMatchObject({
        type: "review",
        title: "Review updated proposal",
        status: "pending",
        analysisId: secondAnalysis.id,
      });

      expect(storedActions).toHaveLength(4);
    } finally {
      await fixture.cleanup();
    }
  });

  it("rolls back analysis completion when suggested-action persistence fails", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      // Seed an existing suggestion at index 0.
      // The repository will attempt to insert another suggestion at index 0,
      // violating the unique (analysisId, suggestionIndex) constraint.
      await db.insert(suggestedActions).values({
        userId: fixture.userId,
        googleAccountId: fixture.googleAccountId,
        emailId: fixture.email.id,
        analysisId: fixture.analysis.id,
        suggestionIndex: 0,
        type: "review",
        title: "Existing review",
        reason: "Already exists.",
        proposal: {
          version: 1,
          type: "review",
        },
      });

      const result = createAnalysisResult(
        [createResponsibilityInput("Prepare project agenda")],
        [
          {
            type: "review",
            title: "Review project details",
            reason: "Some details need attention.",
            responsibilityIndex: 0,
            body: null,
            summary: null,
            description: null,
            proposedTimeText: null,
            location: null,
          },
        ],
      );

      await expect(
        completeEmailAnalysis({
          analysisId: fixture.analysis.id,
          claimToken: claim.claimToken,
          result,
        }),
      ).rejects.toThrow();

      // Analysis completion must have rolled back.
      const [storedAnalysis] = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      expect(storedAnalysis.status).toBe("processing");
      expect(storedAnalysis.isCurrent).toBe(false);
      expect(storedAnalysis.result).toBeNull();
      expect(storedAnalysis.claimToken).toBe(claim.claimToken);

      // Responsibility creation must also have rolled back.
      const storedResponsibilities = await db
        .select()
        .from(responsibilities)
        .where(eq(responsibilities.emailId, fixture.email.id));

      expect(storedResponsibilities).toHaveLength(0);

      // The original suggestion must remain untouched.
      const storedActions = await db
        .select()
        .from(suggestedActions)
        .where(eq(suggestedActions.analysisId, fixture.analysis.id));

      expect(storedActions).toHaveLength(1);
      expect(storedActions[0].title).toBe("Existing review");
    } finally {
      await fixture.cleanup();
    }
  });

  it("marks an analysis as failed after a permanent error", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      const failed = await failEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: claim.claimToken,
        errorCode: "ANALYSIS_PROVIDER_REJECTED",
      });

      expect(failed).toBe(true);

      const [stored] = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      expect(stored.status).toBe("failed");
      expect(stored.errorCode).toBe("ANALYSIS_PROVIDER_REJECTED");
      expect(stored.completedAt).toBeInstanceOf(Date);
      expect(stored.claimToken).toBeNull();
      expect(stored.claimedUntil).toBeNull();
      expect(stored.isCurrent).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  it("releases an analysis back to queued after a transient error", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      const released = await releaseEmailAnalysisClaim({
        analysisId: fixture.analysis.id,
        claimToken: claim.claimToken,
        errorCode: "ANALYSIS_PROVIDER_FAILED",
      });

      expect(released).toBe(true);

      const [stored] = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      expect(stored.status).toBe("queued");
      expect(stored.errorCode).toBe("ANALYSIS_PROVIDER_FAILED");
      expect(stored.claimToken).toBeNull();
      expect(stored.claimedUntil).toBeNull();
      expect(stored.completedAt).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  });

  it("prevents an expired worker from failing an analysis after reclaim", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const firstClaim = await claimEmailAnalysis(fixture.analysis.id);

      if (!firstClaim) {
        throw new Error("Expected first claim");
      }

      await db
        .update(emailAnalyses)
        .set({
          claimedUntil: new Date(Date.now() - 1_000),
        })
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      const secondClaim = await claimEmailAnalysis(fixture.analysis.id);

      if (!secondClaim) {
        throw new Error("Expected second claim");
      }

      const failed = await failEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: firstClaim.claimToken,
        errorCode: "ANALYSIS_PROVIDER_REJECTED",
      });

      expect(failed).toBe(false);

      const [stored] = await db
        .select()
        .from(emailAnalyses)
        .where(eq(emailAnalyses.id, fixture.analysis.id));

      expect(stored.status).toBe("processing");
      expect(stored.claimToken).toBe(secondClaim.claimToken);
      expect(stored.errorCode).toBeNull();
      expect(stored.isCurrent).toBe(false);
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not merge responsibilities when multiple existing rows match", async () => {
    const fixture = await createAnalysisFixture();

    try {
      const [first] = await insertExistingResponsibility(fixture, {
        title: "Review proposal",
        description: "First obligation.",
      });

      const [second] = await insertExistingResponsibility(fixture, {
        title: "Review proposal",
        description: "Second obligation.",
      });

      const claim = await claimEmailAnalysis(fixture.analysis.id);

      if (!claim) {
        throw new Error("Expected analysis claim");
      }

      await completeEmailAnalysis({
        analysisId: fixture.analysis.id,
        claimToken: claim.claimToken,
        result: createAnalysisResult([
          createResponsibilityInput("Review proposal", {
            description: "New AI interpretation.",
          }),
        ]),
      });

      const stored = await db
        .select()
        .from(responsibilities)
        .where(eq(responsibilities.emailId, fixture.email.id));

      expect(stored).toHaveLength(2);

      expect(stored.find((item) => item.id === first.id)?.description).toBe(
        "First obligation.",
      );

      expect(stored.find((item) => item.id === second.id)?.description).toBe(
        "Second obligation.",
      );
    } finally {
      await fixture.cleanup();
    }
  });
});
