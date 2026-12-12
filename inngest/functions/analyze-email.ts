import { NonRetriableError } from "inngest";
import { z } from "zod";

import { inngest } from "@/inngest/client";
import { analyzeEmail } from "@/core/ai/services/analyze-email";
import {
  EmailAnalysisError,
  isNonRetryableProviderError,
} from "@/core/ai/errors";

import {
  claimEmailAnalysis,
  completeEmailAnalysis,
  failEmailAnalysis,
  releaseEmailAnalysisClaim,
} from "@/db/repositories/email-analysis.repository";

const eventSchema = z.object({
  analysisId: z.uuid(),
  emailId: z.uuid(),
  googleAccountId: z.uuid(),
});

export const analyzeEmailFunction = inngest.createFunction(
  {
    id: "analyze-email",
    triggers: [{ event: "email.analysis.requested" }],
    retries: 3,
  },
  async ({ event, step }) => {
    return step.run("analyze-and-persist-email", async () => {
      const parsedEvent = eventSchema.safeParse(event.data);

      if (!parsedEvent.success) {
        throw new NonRetriableError("Invalid email analysis event payload");
      }

      const { analysisId, emailId, googleAccountId } = parsedEvent.data;

      const claim = await claimEmailAnalysis(analysisId);

      // Another worker owns the lease, or this analysis is already complete.
      if (!claim) {
        return { status: "not_claimed" as const };
      }

      try {
        if (
          claim.email.id !== emailId ||
          claim.email.googleAccountId !== googleAccountId
        ) {
          throw new EmailAnalysisError(
            "INVALID_RESPONSE",
            "Analysis event does not match the claimed email",
          );
        }

        const fromAddress = claim.email.fromAddress;

        const sender = fromAddress.name
          ? `${fromAddress.name} <${fromAddress.email}>`
          : fromAddress.email;

        const result = await analyzeEmail({
          subject: claim.email.subject,
          sender,
          receivedAt: claim.email.receivedAt.toISOString(),
          body: claim.email.bodyText ?? "",
        });

        const persisted = await completeEmailAnalysis({
          analysisId,
          claimToken: claim.claimToken,
          result,
        });

        return {
          ...persisted,
          processingStatus: "succeeded" as const,
        };
      } catch (error) {
        const permanentProviderError = isNonRetryableProviderError(error);

        const nonRetryable =
          error instanceof EmailAnalysisError || permanentProviderError;

        const errorCode =
          error instanceof EmailAnalysisError
            ? error.code
            : permanentProviderError
              ? "ANALYSIS_PROVIDER_REJECTED"
              : "ANALYSIS_PROVIDER_FAILED";

        if (nonRetryable) {
          // Permanent failure: persist terminal state before stopping retries.
          await failEmailAnalysis({
            analysisId,
            claimToken: claim.claimToken,
            errorCode,
          });

          throw new NonRetriableError(
            error instanceof Error
              ? error.message
              : "Non-retryable email analysis error",
          );
        }

        // Transient failure: release the lease so Inngest can retry.
        await releaseEmailAnalysisClaim({
          analysisId,
          claimToken: claim.claimToken,
          errorCode,
        });

        throw error;
      }
    });
  },
);
