import { z } from "zod";
import { uuid } from "../../lib/validation.js";

const optionInput = z.object({
  text: z.string().trim().min(1).max(500),
  isCorrect: z.boolean(),
});

const questionInput = z
  .object({
    type: z.enum(["SINGLE", "MULTIPLE", "TRUE_FALSE"]),
    prompt: z.string().trim().min(1).max(1000),
    options: z.array(optionInput).min(2).max(10),
  })
  .superRefine((q, ctx) => {
    const correct = q.options.filter((o) => o.isCorrect).length;
    if (q.type === "TRUE_FALSE" && q.options.length !== 2) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "A true/false question has exactly two options" });
    }
    if (q.type !== "MULTIPLE" && correct !== 1) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Mark exactly one option as correct" });
    }
    if (q.type === "MULTIPLE" && correct < 1) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "Mark at least one option as correct" });
    }
  });

/** The whole quiz is saved at once; questions and options keep the order given. */
export const saveQuizSchema = z.object({
  passingScore: z.number().int().min(0).max(100).default(70),
  questions: z.array(questionInput).max(100),
});

export const submitAttemptSchema = z.object({
  answers: z
    .array(z.object({ questionId: uuid, optionIds: z.array(uuid).max(10) }))
    .max(100),
});

export type SaveQuizInput = z.infer<typeof saveQuizSchema>;
export type SubmitAttemptInput = z.infer<typeof submitAttemptSchema>;
