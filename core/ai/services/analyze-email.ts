import "server-only";

import * as z from "zod";

import { getGeminiClient } from "../client";
import { AI_CONFIG } from "../config";
import { EmailAnalysisError } from "../errors";
import { buildEmailAnalysisPrompt } from "../prompts/email-analysis.prompt";
import { emailAnalysisSchema } from "../schemas/email-analysis.schema";

export interface AnalyzeEmailInput {
  subject: string | null;
  sender: string;
  receivedAt: string;
  body: string;
}

/**
 * Keep the provider schema deliberately simple.
 *
 * Detailed constraints are enforced by emailAnalysisSchema (Zod)
 * after Gemini returns its response.
 */
const geminiResponseSchema = {
  type: "object",
  properties: {
    category: {
      type: "string",
      enum: [
        "Hiring",
        "Fundraising",
        "Customer",
        "Partnership",
        "Finance",
        "Newsletter",
        "Personal",
        "Other",
      ],
    },
    priority: {
      type: "string",
      enum: ["low", "medium", "high", "urgent"],
    },
    summary: {
      type: "string",
    },
    confidence: {
      type: "number",
    },
    responsibilities: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: {
            type: "string",
          },
          description: {
            type: ["string", "null"],
          },
          ownerType: {
            type: "string",
            enum: ["user", "other", "unclear"],
          },
          ownerName: {
            type: ["string", "null"],
          },
          priority: {
            type: "string",
            enum: ["low", "medium", "high", "urgent"],
          },
          deadlineText: {
            type: ["string", "null"],
          },
          deadlineType: {
            type: "string",
            enum: ["explicit", "inferred", "none"],
          },
          deadlineAt: {
            type: ["string", "null"],
          },
        },
        required: [
          "title",
          "description",
          "ownerType",
          "ownerName",
          "priority",
          "deadlineText",
          "deadlineType",
          "deadlineAt",
        ],
        additionalProperties: false,
      },
    },

    suggestedActions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["draft_reply", "schedule_meeting", "review"],
          },
          title: {
            type: "string",
          },
          reason: {
            type: "string",
          },
          responsibilityIndex: {
            type: ["integer", "null"],
          },
          body: {
            type: ["string", "null"],
          },
          summary: {
            type: ["string", "null"],
          },
          description: {
            type: ["string", "null"],
          },
          proposedTimeText: {
            type: ["string", "null"],
          },
          location: {
            type: ["string", "null"],
          },
        },
        required: [
          "type",
          "title",
          "reason",
          "responsibilityIndex",
          "body",
          "summary",
          "description",
          "proposedTimeText",
          "location",
        ],
        additionalProperties: false,
      },
    },
  },
  required: [
    "category",
    "priority",
    "summary",
    "confidence",
    "responsibilities",
    "suggestedActions",
  ],
  additionalProperties: false,
} as const;

export async function analyzeEmail(
  email: AnalyzeEmailInput,
): Promise<z.infer<typeof emailAnalysisSchema>> {
  const prompt = buildEmailAnalysisPrompt(email);

  const interaction = await getGeminiClient().interactions.create({
    model: AI_CONFIG.model,
    input: prompt,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: geminiResponseSchema,
    },
    store: false,
  });

  const outputText = interaction.output_text;

  if (!outputText?.trim()) {
    throw new EmailAnalysisError(
      "EMPTY_RESPONSE",
      "Gemini returned an empty analysis response",
    );
  }

  let output: unknown;

  try {
    output = JSON.parse(outputText);
  } catch (error) {
    throw new EmailAnalysisError(
      "INVALID_JSON",
      "Gemini returned invalid JSON",
      { cause: error },
    );
  }

  const result = emailAnalysisSchema.safeParse(output);

  if (!result.success) {
    throw new EmailAnalysisError(
      "INVALID_RESPONSE",
      "Gemini response failed email analysis validation",
      { cause: result.error },
    );
  }

  return result.data;
}
