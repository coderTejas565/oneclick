import { z } from "zod";

export const EMAIL_CATEGORIES = [
  "Hiring",
  "Fundraising",
  "Customer",
  "Partnership",
  "Finance",
  "Newsletter",
  "Personal",
  "Other",
] as const;

export const emailCategorySchema = z.enum(EMAIL_CATEGORIES);

export const emailPrioritySchema = z.enum(["low", "medium", "high", "urgent"]);

export const responsibilityOwnerSchema = z.enum(["user", "other", "unclear"]);

export const responsibilityDeadlineTypeSchema = z.enum([
  "explicit",
  "inferred",
  "none",
]);

export const responsibilitySchema = z
  .strictObject({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).nullable(),

    ownerType: responsibilityOwnerSchema,
    ownerName: z.string().trim().max(200).nullable(),

    priority: emailPrioritySchema,

    deadlineText: z.string().trim().max(200).nullable(),
    deadlineType: responsibilityDeadlineTypeSchema,
    deadlineAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .superRefine((responsibility, ctx) => {
    if (
      responsibility.deadlineType === "none" &&
      responsibility.deadlineAt !== null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["deadlineAt"],
        message: "deadlineAt must be null when deadlineType is none",
      });
    }
  });

const suggestedActionBase = {
  title: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(1).max(1000),
  responsibilityIndex: z.number().int().nonnegative().nullable(),
};

export const suggestedActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...suggestedActionBase,
    type: z.literal("draft_reply"),

    body: z.string().trim().min(1).max(10000),
    summary: z.null(),
    description: z.null(),
    proposedTimeText: z.null(),
    location: z.null(),
  }),

  z.strictObject({
    ...suggestedActionBase,
    type: z.literal("schedule_meeting"),

    body: z.null(),
    summary: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(4000).nullable(),
    proposedTimeText: z.string().trim().min(1).max(500).nullable(),
    location: z.string().trim().min(1).max(500).nullable(),
  }),

  z.strictObject({
    ...suggestedActionBase,
    type: z.literal("review"),

    body: z.null(),
    summary: z.null(),
    description: z.null(),
    proposedTimeText: z.null(),
    location: z.null(),
  }),
]);

export const emailAnalysisSchema = z
  .strictObject({
    category: emailCategorySchema,
    priority: emailPrioritySchema,
    summary: z.string().trim().min(1).max(1000),
    confidence: z.number().min(0).max(1),
    responsibilities: z.array(responsibilitySchema).max(30),
    suggestedActions: z.array(suggestedActionSchema).max(20),
  })
  .superRefine((analysis, ctx) => {
    analysis.suggestedActions.forEach((action, index) => {
      if (
        action.responsibilityIndex !== null &&
        action.responsibilityIndex >= analysis.responsibilities.length
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["suggestedActions", index, "responsibilityIndex"],
          message:
            "responsibilityIndex references a nonexistent responsibility",
        });
      }
    });
  });

export type EmailAnalysis = z.infer<typeof emailAnalysisSchema>;
export type ResponsibilityAnalysis = z.infer<typeof responsibilitySchema>;
export type SuggestedAction = z.infer<typeof suggestedActionSchema>;
