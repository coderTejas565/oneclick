import { z } from "zod";

export const prepareSuggestedReplyRequestSchema = z
  .object({
    body: z.string().trim().min(1).max(10_000),
  })
  .strict();

export const sendEmailReplyPayloadSchema = z
  .object({
    version: z.literal(1),
    to: z
      .object({
        name: z.string().trim().min(1).max(256).optional(),
        email: z.email(),
      })
      .strict(),
    subject: z.string().max(998).nullable(),
    body: z.string().trim().min(1).max(10_000),
    providerThreadId: z.string().trim().min(1).max(512),
    providerMessageId: z.string().trim().min(1).max(512),
  })
  .strict();

export type PrepareSuggestedReplyRequest = z.infer<
  typeof prepareSuggestedReplyRequestSchema
>;

export type SendEmailReplyPayload = z.infer<typeof sendEmailReplyPayloadSchema>;
