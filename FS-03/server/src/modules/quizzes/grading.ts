import type { QuestionType } from "../../generated/prisma/client.js";
import { badRequest } from "../../lib/errors.js";

export interface GradableQuestion {
  id: string;
  type: QuestionType;
  options: { id: string; isCorrect: boolean }[];
}

export interface SubmittedAnswer {
  questionId: string;
  optionIds: string[];
}

export interface GradeResult {
  correctCount: number;
  totalQuestions: number;
  /** 0-100, rounded down so a score never rounds up into a pass. */
  score: number;
  passed: boolean;
}

/**
 * Rejects answers that reference questions or options outside this quiz,
 * repeat a question or option, or pick several options for a single-answer
 * question. Unanswered questions are allowed and count as wrong.
 */
export function validateAnswers(questions: GradableQuestion[], answers: SubmittedAnswer[]): void {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  for (const answer of answers) {
    const question = byId.get(answer.questionId);
    if (!question) throw badRequest("An answer refers to a question that is not in this quiz", undefined, "INVALID_ANSWER");
    if (seen.has(answer.questionId)) throw badRequest("A question was answered more than once", undefined, "INVALID_ANSWER");
    seen.add(answer.questionId);

    const optionIds = new Set(question.options.map((o) => o.id));
    if (new Set(answer.optionIds).size !== answer.optionIds.length || answer.optionIds.some((id) => !optionIds.has(id))) {
      throw badRequest("An answer contains an option that does not belong to its question", undefined, "INVALID_ANSWER");
    }
    if (question.type !== "MULTIPLE" && answer.optionIds.length > 1) {
      throw badRequest("Single-answer questions accept one option", undefined, "INVALID_ANSWER");
    }
  }
}

/**
 * A question is correct when the selected options are exactly its correct
 * options: one specific option for SINGLE / TRUE_FALSE, the full set (no more,
 * no less) for MULTIPLE. Partial MULTIPLE answers score nothing.
 */
export function gradeAttempt(
  questions: GradableQuestion[],
  answers: SubmittedAnswer[],
  passingScore: number,
): GradeResult {
  const selected = new Map(answers.map((a) => [a.questionId, new Set(a.optionIds)]));
  let correctCount = 0;
  for (const question of questions) {
    const chosen = selected.get(question.id) ?? new Set<string>();
    const correct = question.options.filter((o) => o.isCorrect).map((o) => o.id);
    if (chosen.size === correct.length && correct.every((id) => chosen.has(id))) correctCount++;
  }
  const totalQuestions = questions.length;
  const score = totalQuestions === 0 ? 0 : Math.floor((correctCount / totalQuestions) * 100);
  return { correctCount, totalQuestions, score, passed: totalQuestions > 0 && score >= passingScore };
}
