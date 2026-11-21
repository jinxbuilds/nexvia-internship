import { describe, expect, it } from "vitest";
import { answersFor, enroll, publishedCourse, registerUser } from "./helpers.js";

describe("progress", () => {
  it("tracks lesson completion and the course percentage", async () => {
    const { course, lessons, quiz } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);

    const before = await student.agent.get(`/api/learn/courses/${course.id}`);
    expect(before.body.progress).toEqual({ completedLessons: 0, totalLessons: 3, percent: 0 });

    const text = await student.agent.post(`/api/lessons/${lessons.text}/complete`);
    expect(text.status).toBe(200);
    expect(text.body.courseProgress).toEqual({ completedLessons: 1, totalLessons: 3, percent: 33 });
    const firstCompletedAt = text.body.completedAt;

    // Completing again is idempotent and keeps the original time.
    const again = await student.agent.post(`/api/lessons/${lessons.text}/complete`);
    expect(again.body.completedAt).toBe(firstCompletedAt);
    expect(again.body.courseProgress.completedLessons).toBe(1);

    await student.agent.post(`/api/lessons/${lessons.video}/complete`);
    await student.agent.post(`/api/lessons/${lessons.quiz}/quiz/attempts`).send({ answers: answersFor(quiz, "correct") });

    const player = await student.agent.get(`/api/learn/courses/${course.id}`);
    expect(player.body.progress).toEqual({ completedLessons: 3, totalLessons: 3, percent: 100 });
    expect(player.body.sections[0].lessons.every((l: { completedAt: string | null }) => l.completedAt)).toBe(true);

    const enrollments = await student.agent.get("/api/learn/enrollments");
    expect(enrollments.body.data[0]).toMatchObject({ course: { id: course.id }, progress: { percent: 100 } });
  });

  it("points enrollments at the lesson to resume", async () => {
    const { course, lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const resume = async () => (await student.agent.get("/api/learn/enrollments")).body.data[0].resumeLessonId;

    // Nothing started: the first lesson.
    expect(await resume()).toBe(lessons.text);

    // A started but unfinished video wins.
    await student.agent.put(`/api/lessons/${lessons.video}/progress`).send({ positionSeconds: 30 });
    expect(await resume()).toBe(lessons.video);

    // Last touched lesson is finished: the first unfinished one in course order.
    await student.agent.post(`/api/lessons/${lessons.video}/complete`);
    expect(await resume()).toBe(lessons.text);
    await student.agent.post(`/api/lessons/${lessons.text}/complete`);
    expect(await resume()).toBe(lessons.quiz);
  });

  it("saves and returns the video position", async () => {
    const { course, lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);

    const saved = await student.agent.put(`/api/lessons/${lessons.video}/progress`).send({ positionSeconds: 42 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ videoPositionSeconds: 42, completedAt: null });
    await student.agent.put(`/api/lessons/${lessons.video}/progress`).send({ positionSeconds: 95 });

    const lesson = await student.agent.get(`/api/lessons/${lessons.video}`);
    expect(lesson.body.progress.videoPositionSeconds).toBe(95);

    expect((await student.agent.put(`/api/lessons/${lessons.video}/progress`).send({ positionSeconds: -1 })).status).toBe(400);
    expect((await student.agent.put(`/api/lessons/${lessons.text}/progress`).send({ positionSeconds: 5 })).status).toBe(409);
  });

  it("keeps progress per student", async () => {
    const { course, lessons } = await publishedCourse();
    const a = await registerUser("STUDENT");
    const b = await registerUser("STUDENT");
    await enroll(a, course.id);
    await enroll(b, course.id);
    await a.agent.post(`/api/lessons/${lessons.text}/complete`);

    expect((await a.agent.get(`/api/learn/courses/${course.id}`)).body.progress.completedLessons).toBe(1);
    expect((await b.agent.get(`/api/learn/courses/${course.id}`)).body.progress.completedLessons).toBe(0);
  });
});
