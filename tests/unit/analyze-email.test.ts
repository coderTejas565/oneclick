import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EmailAnalysis } from "@/core/ai/schemas/email-analysis.schema";

const { createInteraction } = vi.hoisted(() => ({
  createInteraction: vi.fn(),
}));

vi.mock("@/core/ai/client", () => ({
  getGeminiClient: () => ({
    interactions: {
      create: createInteraction,
    },
  }),
}));

import { analyzeEmail } from "@/core/ai/services/analyze-email";
import { AI_CONFIG } from "@/core/ai/config";

const email = {
  subject: "Project review",
  sender: "alex@example.com",
  receivedAt: "2026-12-09T10:00:00.000Z",
  body: "Please review the project proposal by Friday.",
};

const validAnalysis: EmailAnalysis = {
  category: "Partnership",
  priority: "medium",
  summary: "Alex requests a review of the project proposal.",
  confidence: 0.95,
  responsibilities: [
    {
      title: "Review the project proposal",
      description: "Review the proposal sent by Alex.",
      ownerType: "user",
      ownerName: null,
      priority: "medium",
      deadlineText: "by Friday",
      deadlineType: "explicit",
      deadlineAt: null,
    },
  ],
  suggestedActions: [
    {
      type: "review",
      title: "Review project proposal",
      reason: "Alex requested a proposal review.",
      responsibilityIndex: 0,
    },
  ],
};

describe("analyzeEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns validated analysis for a valid Gemini response", async () => {
    createInteraction.mockResolvedValue({
      output_text: JSON.stringify(validAnalysis),
    });

    const result = await analyzeEmail(email);

    expect(result).toEqual(validAnalysis);
    expect(createInteraction).toHaveBeenCalledTimes(1);
  });

  it("does not store Gmail content in Gemini interactions", async () => {
    createInteraction.mockResolvedValue({
      output_text: JSON.stringify(validAnalysis),
    });

    await analyzeEmail(email);

    expect(createInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        model: AI_CONFIG.model,
        store: false,
        response_format: expect.objectContaining({
          mime_type: "application/json",
          schema: expect.any(Object),
        }),
      }),
    );
  });

  it("throws INVALID_JSON when Gemini returns malformed JSON", async () => {
    createInteraction.mockResolvedValue({
      output_text: "{ invalid json",
    });

    await expect(analyzeEmail(email)).rejects.toMatchObject({
      code: "INVALID_JSON",
    });
  });

  it("throws INVALID_RESPONSE when Gemini returns invalid structure", async () => {
    createInteraction.mockResolvedValue({
      output_text: JSON.stringify({
        category: "Unknown",
        priority: "medium",
      }),
    });

    await expect(analyzeEmail(email)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("throws EMPTY_RESPONSE when Gemini returns no text", async () => {
    createInteraction.mockResolvedValue({
      output_text: "",
    });

    await expect(analyzeEmail(email)).rejects.toMatchObject({
      code: "EMPTY_RESPONSE",
    });
  });

  it("propagates Gemini API failures", async () => {
    createInteraction.mockRejectedValue(new Error("Gemini API unavailable"));

    await expect(analyzeEmail(email)).rejects.toThrow("Gemini API unavailable");
  });
});
