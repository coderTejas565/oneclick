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

import type { EmailAnalysis } from "@/core/ai/schemas/email-analysis.schema";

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
  items: EmailAnalysis["responsibilities"] = [],
): EmailAnalysis {
  return {
    category: "Partnership",
    priority: "medium",
    summary: "Alex requests a project proposal review.",
    confidence: 0.95,
    responsibilities: items,
    suggestedActions: [],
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
