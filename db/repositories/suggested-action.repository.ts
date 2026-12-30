import { and, desc, eq, isNull } from "drizzle-orm";

import { db } from "@/db/db";
import { pendingActions } from "@/db/action-schema";
import { emails, emailThreads } from "@/db/email-schema";
import { suggestedActions } from "@/db/suggested-action-schema";

import {
  resourceConflictError,
  resourceNotFoundError,
} from "@/core/errors/common-errors";
import { sendEmailReplyPayloadSchema } from "@/core/actions/schemas/send-email-reply.schema";

/**
 * Fetch pending AI suggestions belonging to the authenticated user.
 */
export async function getPendingSuggestedActions(userId: string) {
  return db
    .select({
      suggestion: suggestedActions,
      sourceEmail: {
        id: emails.id,
        subject: emails.subject,
        fromAddress: emails.fromAddress,
        replyToAddresses: emails.replyToAddresses,
        toAddresses: emails.toAddresses,
        receivedAt: emails.receivedAt,
        deletedAt: emails.deletedAt,
        providerMessageId: emails.providerMessageId,
      },
      sourceThread: {
        providerThreadId: emailThreads.providerThreadId,
      },
    })
    .from(suggestedActions)
    .innerJoin(
      emails,
      and(
        eq(emails.id, suggestedActions.emailId),
        eq(emails.googleAccountId, suggestedActions.googleAccountId),
      ),
    )
    .innerJoin(
      emailThreads,
      and(
        eq(emailThreads.id, emails.threadId),
        eq(emailThreads.googleAccountId, emails.googleAccountId),
      ),
    )
    .where(
      and(
        eq(suggestedActions.userId, userId),
        eq(suggestedActions.status, "pending"),
        isNull(emails.deletedAt),
      ),
    )
    .orderBy(desc(suggestedActions.createdAt));
}

/**
 * Fetch one suggestion belonging to the authenticated user.
 */
export async function getSuggestedActionById(
  suggestionId: string,
  userId: string,
) {
  const [result] = await db
    .select({
      suggestion: suggestedActions,
      sourceEmail: {
        id: emails.id,
        subject: emails.subject,
        fromAddress: emails.fromAddress,
        replyToAddresses: emails.replyToAddresses,
        toAddresses: emails.toAddresses,
        receivedAt: emails.receivedAt,
        deletedAt: emails.deletedAt,
        providerMessageId: emails.providerMessageId,
        bodyText: emails.bodyText,
      },
      sourceThread: {
        providerThreadId: emailThreads.providerThreadId,
      },
    })
    .from(suggestedActions)
    .innerJoin(
      emails,
      and(
        eq(emails.id, suggestedActions.emailId),
        eq(emails.googleAccountId, suggestedActions.googleAccountId),
      ),
    )
    .innerJoin(
      emailThreads,
      and(
        eq(emailThreads.id, emails.threadId),
        eq(emailThreads.googleAccountId, emails.googleAccountId),
      ),
    )
    .where(
      and(
        eq(suggestedActions.id, suggestionId),
        eq(suggestedActions.userId, userId),
        isNull(emails.deletedAt),
      ),
    )
    .limit(1);

  return result ?? null;
}

type PrepareSuggestedReplyInput = {
  suggestionId: string;
  userId: string;
  body: string;
};

export async function prepareSuggestedReply({
  suggestionId,
  userId,
  body,
}: PrepareSuggestedReplyInput) {
  return db.transaction(async (tx) => {
    // Lock the suggestion to serialize concurrent preparation requests.
    const [result] = await tx
      .select({
        suggestion: suggestedActions,
        sourceEmail: emails,
        sourceThread: emailThreads,
      })
      .from(suggestedActions)
      .innerJoin(
        emails,
        and(
          eq(emails.id, suggestedActions.emailId),
          eq(emails.googleAccountId, suggestedActions.googleAccountId),
        ),
      )
      .innerJoin(
        emailThreads,
        and(
          eq(emailThreads.id, emails.threadId),
          eq(emailThreads.googleAccountId, emails.googleAccountId),
        ),
      )
      .where(
        and(
          eq(suggestedActions.id, suggestionId),
          eq(suggestedActions.userId, userId),
        ),
      )
      .for("update", { of: suggestedActions });

    if (!result) {
      throw resourceNotFoundError("Suggested action not found.");
    }

    const { suggestion, sourceEmail, sourceThread } = result;

    if (suggestion.type !== "draft_reply") {
      throw resourceConflictError(
        "Only reply suggestions can be prepared as email replies.",
      );
    }

    if (sourceEmail.deletedAt) {
      throw resourceConflictError("The source email is no longer available.");
    }

    const originalProposal = suggestion.proposal;

    if (originalProposal.type !== "draft_reply") {
      throw resourceConflictError("Invalid reply suggestion.");
    }

    // Recipients must come from trusted source email metadata.
    const recipient =
      sourceEmail.replyToAddresses[0] ?? sourceEmail.fromAddress;

    // Validate the original AI proposal and all trusted metadata.
    const originalPayload = sendEmailReplyPayloadSchema.parse({
      version: 1,
      to: recipient,
      subject: sourceEmail.subject,
      body: originalProposal.body,
      providerThreadId: sourceThread.providerThreadId,
      providerMessageId: sourceEmail.providerMessageId,
    });

    // Validate the user-reviewed body before persisting it.
    const payload = sendEmailReplyPayloadSchema.parse({
      ...originalPayload,
      body,
    });

    // Identical retries return the already prepared action.
    if (suggestion.status === "prepared") {
      if (!suggestion.pendingActionId) {
        throw resourceConflictError(
          "The prepared suggestion has no linked pending action.",
        );
      }

      const [existingAction] = await tx
        .select()
        .from(pendingActions)
        .where(
          and(
            eq(pendingActions.id, suggestion.pendingActionId),
            eq(pendingActions.userId, userId),
          ),
        )
        .limit(1);

      if (!existingAction) {
        throw resourceConflictError(
          "The prepared reply action is no longer available.",
        );
      }

      const existingPayload = sendEmailReplyPayloadSchema.parse(
        existingAction.payload,
      );

      const isSamePayload =
        existingPayload.version === payload.version &&
        existingPayload.body === payload.body &&
        existingPayload.subject === payload.subject &&
        existingPayload.providerThreadId === payload.providerThreadId &&
        existingPayload.providerMessageId === payload.providerMessageId &&
        existingPayload.to.email === payload.to.email &&
        existingPayload.to.name === payload.to.name;

      if (!isSamePayload) {
        throw resourceConflictError(
          "This reply has already been prepared with different content.",
        );
      }

      return {
        pendingAction: existingAction,
        created: false,
      };
    }

    if (suggestion.status !== "pending") {
      throw resourceConflictError(
        "This suggestion is no longer available for preparation.",
      );
    }

    // Preparation creates a pending action, never an approved action.
    const [pendingAction] = await tx
      .insert(pendingActions)
      .values({
        userId,
        googleAccountId: suggestion.googleAccountId,
        responsibilityId: suggestion.responsibilityId,
        actionType: "send_email_reply",
        source: "ai",
        payload,
        originalPayload,
        payloadVersion: 1,
        status: "pending_approval",
        idempotencyKey: `suggested-reply:${suggestion.id}`,
      })
      .returning();

    const [updatedSuggestion] = await tx
      .update(suggestedActions)
      .set({
        status: "prepared",
        pendingActionId: pendingAction.id,
      })
      .where(
        and(
          eq(suggestedActions.id, suggestion.id),
          eq(suggestedActions.userId, userId),
          eq(suggestedActions.status, "pending"),
        ),
      )
      .returning();

    if (!updatedSuggestion) {
      throw resourceConflictError("The suggestion could not be prepared.");
    }

    return {
      pendingAction,
      created: true,
    };
  });
}
