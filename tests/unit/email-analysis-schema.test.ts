import { describe, expect, it } from "vitest";

import { emailAnalysisSchema } from "@/core/ai/schemas/email-analysis.schema";

const validAnalysis = {
  category: "Partnership",
  priority: "medium",
  summary: "A project review was requested.",
  confidence: 0.95,
  responsibilities: [
    {
      title: "Review project proposal",
      description: "Review the proposal.",
      ownerType: "user",
      ownerName: null,
      priority: "medium",
      deadlineText: null,
      deadlineType: "none",
      deadlineAt: null,
    },
  ],
  suggestedActions: [
    {
      type: "review",
      title: "Review proposal",
      reason: "The sender requested a review.",
      responsibilityIndex: 0,
      body: null,
      summary: null,
      description: null,
      proposedTimeText: null,
      location: null,
    },
  ],
};

describe("Email analysis schema", () => {
  it("accepts a valid analysis", () => {
    expect(emailAnalysisSchema.safeParse(validAnalysis).success).toBe(true);
  });

  it("rejects a deadline date when deadline type is none", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      responsibilities: [
        {
          ...validAnalysis.responsibilities[0],
          deadlineAt: "2026-12-12T10:00:00.000Z",
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects suggested actions referencing nonexistent responsibilities", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          ...validAnalysis.suggestedActions[0],
          responsibilityIndex: 5,
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("accepts a valid draft reply proposal", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          type: "draft_reply",
          title: "Draft a response",
          reason: "The sender requested confirmation.",
          responsibilityIndex: 0,
          body: "Thanks for reaching out. I will review the proposal.",
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects a draft reply without a body", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          type: "draft_reply",
          title: "Draft a response",
          reason: "A response is needed.",
          responsibilityIndex: null,
          body: null,
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("accepts a meeting proposal with uncertain timing", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          type: "schedule_meeting",
          title: "Arrange project discussion",
          reason: "The sender requested a discussion.",
          responsibilityIndex: null,
          body: null,
          summary: "Project discussion",
          description: null,
          proposedTimeText: "Sometime next week",
          location: null,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it("rejects a meeting proposal without a summary", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          type: "schedule_meeting",
          title: "Arrange meeting",
          reason: "The sender requested a discussion.",
          responsibilityIndex: null,
          body: null,
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects executable proposal data on a review suggestion", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          type: "review",
          title: "Review proposal",
          reason: "The sender requested a review.",
          responsibilityIndex: null,
          body: "Thanks for your email.",
          summary: null,
          description: null,
          proposedTimeText: null,
          location: null,
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects unexpected suggestion properties", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          ...validAnalysis.suggestedActions[0],
          recipient: "attacker@example.com",
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects empty meeting proposal fields", () => {
    const result = emailAnalysisSchema.safeParse({
      ...validAnalysis,
      suggestedActions: [
        {
          type: "schedule_meeting",
          title: "Arrange project discussion",
          reason: "The sender requested a discussion.",
          responsibilityIndex: null,
          body: null,
          summary: "Project discussion",
          description: "   ",
          proposedTimeText: null,
          location: null,
        },
      ],
    });

    expect(result.success).toBe(false);
  });
});
