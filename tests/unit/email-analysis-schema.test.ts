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
});
