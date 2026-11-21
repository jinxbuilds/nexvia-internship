import request from "supertest";
import { describe, expect, it } from "vitest";
import { answersFor, app, enroll, publishedCourse, registerUser, type SavedQuiz } from "./helpers.js";

/** Every key path in a JSON value, e.g. "questions.0.options.1.text". */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => keyPaths(v, `${prefix}${i}.`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => [`${prefix}${k}`, ...keyPaths(v, `${prefix}${k}.`)]);
  }
  return [];
}

/**
 * Fails if a response carries anything that marks which options are correct:
 * an `isCorrect` / `correct*Option*` key anywhere, or a list of the correct
 * option ids.
 */
function expectNoAnswerLeak(body: unknown, quiz: SavedQuiz, label: string) {
  const leakingKeys = keyPaths(body).filter((p) => /(^|\.)(isCorrect|correct(Option|Answer)s?(Ids?)?)$/i.test(p));
  expect(leakingKeys, `${label} leaks answer keys`).toEqual([]);

  const correctIds = quiz.questions.flatMap((q) => q.options.filter((o) => o.isCorrect).map((o) => o.id));
  const allIds = new Set(quiz.questions.flatMap((q) => q.options.map((o) => o.id)));
  // Option ids may appear (the student needs them to answer), but never as a
  // set that singles out exactly the correct ones.
  const text = JSON.stringify(body);
  const presentIds = [...allIds].filter((id) => text.includes(id));
  if (presentIds.length > 0) {
    expect(presentIds.sort(), `${label} exposes only the correct option ids`).not.toEqual([...correctIds].sort());
  }
}

describe("quiz answers never leak to students", () => {
  it("scans every student-facing response", async () => {
    const { course, lessons, quiz } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const base = `/api/lessons/${lessons.quiz}`;

    const responses: [string, unknown][] = [];
    const record = async (label: string, res: request.Response, status = 200) => {
      expect(res.status, label).toBe(status);
      responses.push([label, res.body]);
      return res;
    };

    await record("catalog list", await request(app).get("/api/courses"));
    await record("catalog detail", await request(app).get(`/api/courses/${course.slug}`));
    await record("catalog detail (student)", await student.agent.get(`/api/courses/${course.slug}`));
    await record("course player", await student.agent.get(`/api/learn/courses/${course.id}`));
    await record("enrollments", await student.agent.get("/api/learn/enrollments"));
    await record("quiz lesson", await student.agent.get(base));
    const quizView = await record("quiz", await student.agent.get(`${base}/quiz`));
    await record("failed attempt", await student.agent.post(`${base}/quiz/attempts`).send({ answers: answersFor(quiz, "wrong") }), 201);
    await record("passed attempt", await student.agent.post(`${base}/quiz/attempts`).send({ answers: answersFor(quiz, "correct") }), 201);
    await record("attempt list", await student.agent.get(`${base}/quiz/attempts`));
    await record("quiz after attempts", await student.agent.get(`${base}/quiz`));
    await record("invalid attempt", await student.agent.post(`${base}/quiz/attempts`).send({ answers: [{ questionId: quiz.questions[0]!.id, optionIds: [crypto.randomUUID()] }] }), 400);

    for (const [label, body] of responses) expectNoAnswerLeak(body, quiz, label);

    // The quiz view exposes exactly the fields a student needs.
    for (const question of quizView.body.questions) {
      expect(Object.keys(question).sort()).toEqual(["id", "options", "position", "prompt", "type"]);
      for (const option of question.options) expect(Object.keys(option).sort()).toEqual(["id", "position", "text"]);
    }
  });

  it("does not reveal answers to non-owner instructors or students via the builder endpoint", async () => {
    const { lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    const other = await registerUser("INSTRUCTOR");
    expect((await student.agent.get(`/api/instructor/lessons/${lessons.quiz}/quiz`)).status).toBe(403);
    expect((await other.agent.get(`/api/instructor/lessons/${lessons.quiz}/quiz`)).status).toBe(404);
  });

  it("gives the owning instructor the answers", async () => {
    const { instructor, lessons } = await publishedCourse();
    const res = await instructor.agent.get(`/api/instructor/lessons/${lessons.quiz}/quiz`);
    expect(res.status).toBe(200);
    expect(res.body.questions[0].options.some((o: { isCorrect: boolean }) => o.isCorrect)).toBe(true);
  });
});
