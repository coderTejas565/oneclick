import { db } from "@/db/db";

import { and, desc, eq, sql } from "drizzle-orm";

import { emails, emailThreads } from "@/db/email-schema";
import { emailClassifications } from "@/db/email-classification-schema";
import { googleAccounts } from "@/db/google-account-schema";

import { emailAnalyses } from "@/db/email-analysis-schema";
import { isNull } from "drizzle-orm";

export async function getEmailById(userId: string, emailId: string) {
  const result = await db
    .select({
      email: emails,
      analysis: emailAnalyses,
    })
    .from(emails)
    .innerJoin(googleAccounts, eq(emails.googleAccountId, googleAccounts.id))
    .leftJoin(
      emailAnalyses,
      and(
        eq(emailAnalyses.emailId, emails.id),
        eq(emailAnalyses.isCurrent, true),
      ),
    )
    .where(
      and(
        eq(googleAccounts.userId, userId),
        eq(emails.id, emailId),
        isNull(emails.deletedAt),
      ),
    )
    .limit(1);

  return result[0] ?? null;
}

export async function getEmailByProviderMessageId(
  googleAccountId: string,
  providerMessageId: string,
) {
  const result = await db
    .select({
      email: emails,
      classification: emailClassifications,
    })
    .from(emails)
    .leftJoin(emailClassifications, eq(emailClassifications.emailId, emails.id))
    .where(
      and(
        eq(emails.googleAccountId, googleAccountId),
        eq(emails.providerMessageId, providerMessageId),
      ),
    )
    .limit(1);

  return result[0] ?? null;
}

export async function saveEmail(emailData: typeof emails.$inferInsert) {
  const result = await db.insert(emails).values(emailData).returning();

  return result[0];
}

export async function getAllEmails(userId: string) {
  return db
    .select({
      email: emails,
      classification: emailClassifications,
    })
    .from(emails)
    .innerJoin(googleAccounts, eq(emails.googleAccountId, googleAccounts.id))
    .leftJoin(emailClassifications, eq(emailClassifications.emailId, emails.id))
    .where(eq(googleAccounts.userId, userId))
    .orderBy(desc(emails.receivedAt));
}

type SaveProcessedEmailInput = Omit<
  typeof emails.$inferInsert,
  "id" | "threadId" | "googleAccountId"
> & {
  googleAccountId: string;
  providerThreadId: string;

  classification: {
    category: string;
    priority: string;
    summary: string | null;
    actionRequired: boolean;
    suggestedAction: string | null;
    confidence: number | null;
    modelProvider: string;
    modelName: string;
    promptVersion: string;
    metadata: unknown;
  };
};

export async function saveProcessedEmail(input: SaveProcessedEmailInput) {
  return db.transaction(async (tx) => {
    const now = new Date();

    // 1. Find or create the Gmail thread.
    const [thread] = await tx
      .insert(emailThreads)
      .values({
        googleAccountId: input.googleAccountId,
        providerThreadId: input.providerThreadId,
        subject: input.subject,
        snippet: input.snippet,
        latestMessageAt: input.receivedAt,
        providerHistoryId: input.providerHistoryId,
        syncedAt: now,
      })
      .onConflictDoUpdate({
        target: [emailThreads.googleAccountId, emailThreads.providerThreadId],
        set: {
          subject: input.subject,
          snippet: input.snippet,
          latestMessageAt: sql`
            GREATEST(
              COALESCE(${emailThreads.latestMessageAt}, ${input.receivedAt}),
              ${input.receivedAt}
            )
          `,
          providerHistoryId: input.providerHistoryId,
          syncedAt: now,
          updatedAt: now,
        },
      })
      .returning({
        id: emailThreads.id,
      });

    if (!thread) {
      throw new Error("Failed to create or retrieve email thread");
    }

    // 2. Insert the email, avoiding duplicate Gmail messages.
    const { googleAccountId, providerThreadId, classification, ...emailData } =
      input;

    const [insertedEmail] = await tx
      .insert(emails)
      .values({
        ...emailData,
        googleAccountId,
        threadId: thread.id,
      })
      .onConflictDoNothing({
        target: [emails.googleAccountId, emails.providerMessageId],
      })
      .returning();

    let savedEmail = insertedEmail;

    // 3. Retrieve the existing email if it was already processed.
    if (!savedEmail) {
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
        throw new Error("Failed to retrieve persisted email");
      }

      savedEmail = existingEmail;
    } else {
      // Increment only when a new message was actually inserted.
      await tx
        .update(emailThreads)
        .set({
          messageCount: sql`${emailThreads.messageCount} + 1`,
          updatedAt: now,
        })
        .where(eq(emailThreads.id, thread.id));
    }

    // 4. Insert or update the AI classification.
    await tx
      .insert(emailClassifications)
      .values({
        emailId: savedEmail.id,
        ...classification,
        classifiedAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: emailClassifications.emailId,
        set: {
          ...classification,
          classifiedAt: now,
          updatedAt: now,
        },
      });

    // 5. Return the persisted email.
    return savedEmail;
  });
}

export async function getEmailForReply(userId: string, emailId: string) {
  const result = await db
    .select({
      email: emails,
      providerThreadId: emailThreads.providerThreadId,
    })
    .from(emails)
    .innerJoin(googleAccounts, eq(emails.googleAccountId, googleAccounts.id))
    .innerJoin(emailThreads, eq(emails.threadId, emailThreads.id))
    .where(and(eq(googleAccounts.userId, userId), eq(emails.id, emailId)))
    .limit(1);

  return result[0] ?? null;
}

export async function getInboxEmails(userId: string) {
  return db
    .select({
      email: emails,
      analysis: emailAnalyses,
    })
    .from(emails)
    .innerJoin(googleAccounts, eq(emails.googleAccountId, googleAccounts.id))
    .leftJoin(
      emailAnalyses,
      and(
        eq(emailAnalyses.emailId, emails.id),
        eq(emailAnalyses.isCurrent, true),
      ),
    )
    .where(and(eq(googleAccounts.userId, userId), isNull(emails.deletedAt)))
    .orderBy(desc(emails.receivedAt));
}
