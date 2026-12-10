const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

export const AI_CONFIG = {
  provider: "google",
  model: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  promptVersion: "email-analysis-v1",
} as const;

export function getGeminiApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  return apiKey;
}
