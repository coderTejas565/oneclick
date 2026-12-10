import "server-only";

import { GoogleGenAI } from "@google/genai";
import { getGeminiApiKey } from "./config";

let client: GoogleGenAI | undefined;

export function getGeminiClient(): GoogleGenAI {
  if (!client) {
    client = new GoogleGenAI({
      apiKey: getGeminiApiKey(),
    });
  }

  return client;
}
