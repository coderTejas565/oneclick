import { and, eq, sql } from "drizzle-orm";
import { AI_CONFIG } from "@/core/ai/config";

import { db } from "@/db/db";
import { emails, emailThreads } from "@/db/email-schema";
import { emailAnalyses } from "@/db/email-analysis-schema";
import { outboxEvents } from "@/db/outbox-schema";

type IngestEmailInput = Omit<
  typeof emails.$inferInsert,
  "id" | "threadId" | "googleAccountId"
> & {
  googleAccountId: string;
  providerThreadId: string;
};

const ANALYSIS_EVENT = "email.analysis.requested";

export async function ingestEmail(input: IngestEmailInput) {
  return db.transaction(async (tx) => {
    const now = new Date();

    const { googleAccountId, providerThreadId, ...emailData } = input;

    // 1. Find or create the Gmail thread.
    const [insertedThread] = await tx
      .insert(emailThreads)
      .values({
        googleAccountId,
        providerThreadId,
        subject: emailData.subject,
        snippet: emailData.snippet,
        latestMessageAt: emailData.receivedAt,
        providerHistoryId: emailData.providerHistoryId,
        syncedAt: now,
      })
      .onConflictDoNothing({
        target: [emailThreads.googleAccountId, emailThreads.providerThreadId],
      })
      .returning({
        id: emailThreads.id,
      });

    let threadId = insertedThread?.id;

    if (!threadId) {
      const [existingThread] = await tx
        .select({
          id: emailThreads.id,
        })
        .from(emailThreads)
        .where(
          and(
            eq(emailThreads.googleAccountId, googleAccountId),
            eq(emailThreads.providerThreadId, providerThreadId),
          ),
        )
        .limit(1);

      if (!existingThread) {
        throw new Error("Failed to create or retrieve email thread");
      }

      threadId = existingThread.id;
    }

    // 2. Insert the Gmail message.
    const [insertedEmail] = await tx
      .insert(emails)
      .values({
        ...emailData,
        googleAccountId,
        threadId,
        syncedAt: now,
      })
      .onConflictDoNothing({
        target: [emails.googleAccountId, emails.providerMessageId],
      })
      .returning();

    // 3. Duplicate delivery: return existing email.
    if (!insertedEmail) {
      const [existingEmail] = await tx
        .select()
        .from(emails)
        .where(
          and(
            eq(emails.googleAccountId, googleAccountId),
            eq(emails.providerMessageId, emailData.providerMessageId),
          ),
        )
        .limit(1);

      if (!existingEmail) {
        throw new Error("Failed to retrieve existing email");
      }

      return existingEmail;
    }

    // 4. Update thread metadata for a genuinely new message.
    // Older messages cannot replace metadata of newer messages.
    await tx
      .update(emailThreads)
      .set({
        subject: sql`
          CASE
            WHEN ${emailThreads.latestMessageAt} IS NULL
              OR ${emailData.receivedAt} >= ${emailThreads.latestMessageAt}
            THEN ${emailData.subject}
            ELSE ${emailThreads.subject}
          END
        `,
        snippet: sql`
          CASE
            WHEN ${emailThreads.latestMessageAt} IS NULL
              OR ${emailData.receivedAt} >= ${emailThreads.latestMessageAt}
            THEN ${emailData.snippet}
            ELSE ${emailThreads.snippet}
          END
        `,
        providerHistoryId: sql`
          CASE
            WHEN ${emailThreads.latestMessageAt} IS NULL
              OR ${emailData.receivedAt} >= ${emailThreads.latestMessageAt}
            THEN ${emailData.providerHistoryId ?? null}
            ELSE ${emailThreads.providerHistoryId}
          END
        `,
        latestMessageAt: sql`
          GREATEST(
            COALESCE(
              ${emailThreads.latestMessageAt},
              ${emailData.receivedAt}
            ),
            ${emailData.receivedAt}
          )
        `,
        messageCount: sql`${emailThreads.messageCount} + 1`,
        syncedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(emailThreads.id, threadId),
          eq(emailThreads.googleAccountId, googleAccountId),
        ),
      );

    // 5. Create the first analysis run.
    const [analysis] = await tx
      .insert(emailAnalyses)
      .values({
        emailId: insertedEmail.id,
        runNumber: 1,
        status: "queued",
        isCurrent: false,
        modelProvider: AI_CONFIG.provider,
        modelName: AI_CONFIG.model,
        promptVersion: AI_CONFIG.promptVersion,
      })
      .returning({
        id: emailAnalyses.id,
      });

    if (!analysis) {
      throw new Error("Failed to create email analysis run");
    }

    // 6. Record the asynchronous analysis request.
    await tx.insert(outboxEvents).values({
      eventName: ANALYSIS_EVENT,
      payload: {
        emailId: insertedEmail.id,
        analysisId: analysis.id,
        googleAccountId,
      },
      dedupeKey: `email-analysis:${analysis.id}:requested`,
      status: "pending",
      availableAt: now,
    });

    return insertedEmail;
  });
}
