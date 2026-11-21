import { describe, expect, it } from "vitest";
import { gradeAttempt, validateAnswers, type GradableQuestion } from "../src/modules/quizzes/grading.js";
import { addLesson, addSection, answersFor, createCourse, enroll, publishedCourse, registerUser } from "./helpers.js";

const single: GradableQuestion = {
  id: "q1",
  type: "SINGLE",
  options: [
    { id: "a", isCorrect: false },
    { id: "b", isCorrect: true },
    { id: "c", isCorrect: false },
  ],
};
const multiple: GradableQuestion = {
  id: "q2",
  type: "MULTIPLE",
  options: [
    { id: "d", isCorrect: true },
    { id: "e", isCorrect: false },
    { id: "f", isCorrect: true },
  ],
};
const trueFalse: GradableQuestion = {
  id: "q3",
  type: "TRUE_FALSE",
  options: [
    { id: "t", isCorrect: false },
    { id: "u", isCorrect: true },
  ],
};
const questions = [single, multiple, trueFalse];

describe("gradeAttempt", () => {
  it("scores all-correct answers 100", () => {
    const result = gradeAttempt(questions, [
      { questionId: "q1", optionIds: ["b"] },
      { questionId: "q2", optionIds: ["f", "d"] },
      { questionId: "q3", optionIds: ["u"] },
    ], 70);
    expect(result).toEqual({ correctCount: 3, totalQuestions: 3, score: 100, passed: true });
  });

  it("gives no credit for partial or over-selected MULTIPLE answers", () => {
    const partial = gradeAttempt([multiple], [{ questionId: "q2", optionIds: ["d"] }], 50);
    const extra = gradeAttempt([multiple], [{ questionId: "q2", optionIds: ["d", "e", "f"] }], 50);
    expect(partial.correctCount).toBe(0);
    expect(extra.correctCount).toBe(0);
  });

  it("counts unanswered questions as wrong and rounds the score down", () => {
    const result = gradeAttempt(questions, [
      { questionId: "q1", optionIds: ["b"] },
      { questionId: "q3", optionIds: ["u"] },
    ], 67);
    // 2/3 = 66.67% -> 66, below 67: rounding down never turns a fail into a pass.
    expect(result).toEqual({ correctCount: 2, totalQuestions: 3, score: 66, passed: false });
  });

  it("passes exactly at the threshold", () => {
    const result = gradeAttempt([single, trueFalse], [{ questionId: "q1", optionIds: ["b"] }], 50);
    expect(result).toMatchObject({ score: 50, passed: true });
  });

  it("validates answer structure", () => {
    expect(() => validateAnswers(questions, [{ questionId: "nope", optionIds: [] }])).toThrow(/not in this quiz/);
    expect(() => validateAnswers(questions, [{ questionId: "q1", optionIds: ["d"] }])).toThrow(/does not belong/);
    expect(() => validateAnswers(questions, [{ questionId: "q1", optionIds: ["a", "b"] }])).toThrow(/one option/);
    expect(() => validateAnswers(questions, [{ questionId: "q2", optionIds: ["d", "d"] }])).toThrow(/does not belong/);
    expect(() =>
      validateAnswers(questions, [
        { questionId: "q1", optionIds: ["a"] },
        { questionId: "q1", optionIds: ["b"] },
      ]),
    ).toThrow(/more than once/);
    expect(() => validateAnswers(questions, [{ questionId: "q2", optionIds: ["d", "f"] }])).not.toThrow();
  });
});

describe("quiz attempts through the API", () => {
  it("grades on the server and completes the lesson on a pass", async () => {
    const { course, lessons, quiz } = await publishedCourse(); // passingScore 60, 3 questions
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const url = `/api/lessons/${lessons.quiz}/quiz/attempts`;

    const failed = await student.agent.post(url).send({ answers: answersFor(quiz, "wrong") });
    expect(failed.status).toBe(201);
    expect(failed.body).toMatchObject({ score: 0, correctCount: 0, totalQuestions: 3, passed: false, lessonCompleted: false });

    // One of three correct = 33 -> fail.
    const [first] = answersFor(quiz, "correct");
    const one = await student.agent.post(url).send({ answers: [first] });
    expect(one.body).toMatchObject({ score: 33, passed: false });

    const passed = await student.agent.post(url).send({ answers: answersFor(quiz, "correct") });
    expect(passed.body).toMatchObject({ score: 100, correctCount: 3, passed: true, passingScore: 60, lessonCompleted: true });
    expect(passed.body.courseProgress).toEqual({ completedLessons: 1, totalLessons: 3, percent: 33 });

    // A later failing attempt does not undo the completion.
    const after = await student.agent.post(url).send({ answers: [] });
    expect(after.body).toMatchObject({ passed: false, lessonCompleted: true });

    const list = await student.agent.get(url);
    expect(list.body.data).toHaveLength(4);
    const quizView = await student.agent.get(`/api/lessons/${lessons.quiz}/quiz`);
    expect(quizView.body.bestAttempt).toMatchObject({ score: 100, passed: true });
  });

  it("does not let a student mark a quiz lesson complete directly", async () => {
    const { course, lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const res = await student.agent.post(`/api/lessons/${lessons.quiz}/complete`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("QUIZ_COMPLETION_REQUIRED");
  });

  it("rejects malformed answers with 400 and stores nothing", async () => {
    const { course, lessons, quiz } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const url = `/api/lessons/${lessons.quiz}/quiz/attempts`;
    const [q1, q2] = quiz.questions;
    // An option from another question.
    const res = await student.agent.post(url).send({ answers: [{ questionId: q1!.id, optionIds: [q2!.options[0]!.id] }] });
    expect(res.status).toBe(400);
    expect((await student.agent.get(url)).body.data).toHaveLength(0);
  });

  it("validates quiz structure when the instructor saves it", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const section = await addSection(instructor, course.id);
    const lesson = await addLesson(instructor, section.id, "QUIZ");
    const save = (questions: unknown[]) =>
      instructor.agent.put(`/api/instructor/lessons/${lesson.id}/quiz`).send({ passingScore: 50, questions });

    const opts = (...correct: boolean[]) => correct.map((isCorrect, i) => ({ text: `Option ${i}`, isCorrect }));
    expect((await save([{ type: "SINGLE", prompt: "Q", options: opts(true, true) }])).status).toBe(400);
    expect((await save([{ type: "SINGLE", prompt: "Q", options: opts(false, false) }])).status).toBe(400);
    expect((await save([{ type: "MULTIPLE", prompt: "Q", options: opts(false, false, false) }])).status).toBe(400);
    expect((await save([{ type: "TRUE_FALSE", prompt: "Q", options: opts(true, false, false) }])).status).toBe(400);
    expect((await save([{ type: "SINGLE", prompt: "Q", options: opts(true) }])).status).toBe(400);
    expect((await save([{ type: "MULTIPLE", prompt: "Q", options: opts(true, false, true) }])).status).toBe(200);
  });
});
