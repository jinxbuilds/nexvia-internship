import { assertEditable, assertLearner, findOwnedLesson, loadLessonForViewer } from "../../lib/course-access.js";
import { conflict, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { courseProgress, markLessonComplete } from "../../lib/progress.js";
import { issueIfComplete } from "../certificates/certificates.service.js";
import type { AuthUser } from "../../types/express.js";
import { gradeAttempt, validateAnswers } from "./grading.js";
import type { SaveQuizInput, SubmitAttemptInput } from "./quizzes.schemas.js";

// ---------------------------------------------------------------------------
// Instructor: build the quiz (answers included).
// ---------------------------------------------------------------------------

const instructorQuizInclude = {
  questions: {
    orderBy: { position: "asc" },
    include: { options: { orderBy: { position: "asc" } } },
  },
} as const;

async function ownedQuizLesson(lessonId: string, instructorId: string) {
  const lesson = await findOwnedLesson(lessonId, instructorId);
  if (lesson.type !== "QUIZ") throw notFound("Quiz");
  return lesson;
}

export async function getForInstructor(lessonId: string, instructorId: string) {
  await ownedQuizLesson(lessonId, instructorId);
  return prisma.quiz.findUniqueOrThrow({ where: { lessonId }, include: instructorQuizInclude });
}

/**
 * Replaces the quiz's questions and options. Earlier attempts keep the score
 * they were graded with.
 */
export async function save(lessonId: string, instructorId: string, input: SaveQuizInput) {
  const lesson = await ownedQuizLesson(lessonId, instructorId);
  assertEditable(lesson.section.course);
  return prisma.$transaction(async (tx) => {
    const quiz = await tx.quiz.upsert({
      where: { lessonId },
      create: { lessonId, passingScore: input.passingScore },
      update: { passingScore: input.passingScore },
    });
    await tx.question.deleteMany({ where: { quizId: quiz.id } });
    for (const [position, q] of input.questions.entries()) {
      await tx.question.create({
        data: {
          quizId: quiz.id,
          type: q.type,
          prompt: q.prompt,
          position,
          options: { create: q.options.map((o, i) => ({ text: o.text, isCorrect: o.isCorrect, position: i })) },
        },
      });
    }
    return tx.quiz.findUniqueOrThrow({ where: { id: quiz.id }, include: instructorQuizInclude });
  });
}

// ---------------------------------------------------------------------------
// Learner: take the quiz. `isCorrect` is never selected in this section.
// ---------------------------------------------------------------------------

/** The only option fields a student-facing response may contain. */
const studentOptionSelect = { id: true, text: true, position: true } as const;

const attemptSelect = {
  id: true,
  score: true,
  correctCount: true,
  totalQuestions: true,
  passed: true,
  createdAt: true,
} as const;

async function quizLessonForViewer(lessonId: string, user: AuthUser) {
  const access = await loadLessonForViewer(lessonId, user);
  if (access.lesson.type !== "QUIZ") throw notFound("Quiz");
  return access;
}

export async function getForStudent(lessonId: string, user: AuthUser) {
  const { viewer } = await quizLessonForViewer(lessonId, user);
  const quiz = await prisma.quiz.findUnique({
    where: { lessonId },
    select: {
      id: true,
      passingScore: true,
      questions: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          type: true,
          prompt: true,
          position: true,
          options: { orderBy: { position: "asc" }, select: studentOptionSelect },
        },
      },
    },
  });
  if (!quiz) throw notFound("Quiz");

  const bestAttempt =
    viewer === "ENROLLED"
      ? await prisma.quizAttempt.findFirst({
          where: { quizId: quiz.id, userId: user.id },
          orderBy: [{ score: "desc" }, { createdAt: "asc" }],
          select: attemptSelect,
        })
      : null;
  return { ...quiz, lessonId, bestAttempt };
}

export async function submitAttempt(lessonId: string, user: AuthUser, input: SubmitAttemptInput) {
  const { viewer, course } = await quizLessonForViewer(lessonId, user);
  assertLearner(viewer);

  const quiz = await prisma.quiz.findUnique({
    where: { lessonId },
    include: { questions: { include: { options: { select: { id: true, isCorrect: true } } } } },
  });
  if (!quiz) throw notFound("Quiz");
  if (quiz.questions.length === 0) throw conflict("This quiz has no questions yet", "QUIZ_EMPTY");

  validateAnswers(quiz.questions, input.answers);
  const result = gradeAttempt(quiz.questions, input.answers, quiz.passingScore);

  const outcome = await prisma.$transaction(async (tx) => {
    const attempt = await tx.quizAttempt.create({
      data: { quizId: quiz.id, userId: user.id, answers: input.answers, ...result },
      select: attemptSelect,
    });
    // A passing attempt completes the quiz lesson.
    if (result.passed) await markLessonComplete(user.id, lessonId, tx);
    const progress = await tx.lessonProgress.findUnique({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      select: { completedAt: true },
    });
    return {
      ...attempt,
      passingScore: quiz.passingScore,
      lessonCompleted: Boolean(progress?.completedAt),
      courseProgress: await courseProgress(user.id, course.id, tx),
    };
  });
  // After the commit, so the certificate sees the completed quiz lesson.
  if (outcome.lessonCompleted) await issueIfComplete(user.id, course.id);
  return outcome;
}

export async function listAttempts(lessonId: string, user: AuthUser) {
  const { viewer } = await quizLessonForViewer(lessonId, user);
  assertLearner(viewer);
  return prisma.quizAttempt.findMany({
    where: { quiz: { lessonId }, userId: user.id },
    orderBy: { createdAt: "desc" },
    select: attemptSelect,
  });
}
