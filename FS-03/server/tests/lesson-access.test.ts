import request from "supertest";
import { describe, expect, it } from "vitest";
import { addLesson, addSection, app, createAdmin, createCourse, enroll, publishedCourse, registerUser } from "./helpers.js";

const lessonEndpoints = (lessons: { text: string; video: string; quiz: string }) => [
  `/api/lessons/${lessons.text}`,
  `/api/lessons/${lessons.video}`,
  `/api/lessons/${lessons.video}/video`,
  `/api/lessons/${lessons.quiz}/quiz`,
];

describe("lesson access", () => {
  it("requires a session", async () => {
    const { lessons, course } = await publishedCourse();
    for (const url of [...lessonEndpoints(lessons), `/api/learn/courses/${course.id}`]) {
      expect((await request(app).get(url)).status, url).toBe(401);
    }
  });

  it("refuses students who are not enrolled (403 NOT_ENROLLED)", async () => {
    const { lessons, course } = await publishedCourse();
    const student = await registerUser("STUDENT");
    for (const url of [...lessonEndpoints(lessons), `/api/learn/courses/${course.id}`]) {
      const res = await student.agent.get(url);
      expect(res.status, url).toBe(403);
      expect(res.body.error.code, url).toBe("NOT_ENROLLED");
    }
    const submit = await student.agent.post(`/api/lessons/${lessons.quiz}/quiz/attempts`).send({ answers: [] });
    expect(submit.status).toBe(403);
    expect((await student.agent.post(`/api/lessons/${lessons.text}/complete`)).status).toBe(403);
  });

  it("refuses other instructors", async () => {
    const { lessons } = await publishedCourse();
    const other = await registerUser("INSTRUCTOR");
    for (const url of lessonEndpoints(lessons)) expect((await other.agent.get(url)).status, url).toBe(403);
  });

  it("allows enrolled students", async () => {
    const { lessons, course } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    for (const url of lessonEndpoints(lessons)) expect((await student.agent.get(url)).status, url).toBe(200);

    const text = await student.agent.get(`/api/lessons/${lessons.text}`);
    expect(text.body).toMatchObject({ type: "TEXT", textContent: "Lesson body.", viewer: "ENROLLED" });
    const video = await student.agent.get(`/api/lessons/${lessons.video}`);
    expect(video.body.video).toEqual({ status: "UPLOADED", mimeType: "video/mp4", streamUrl: `/api/lessons/${lessons.video}/video`,
      streamExpiresAt: null,
      hlsUrl: null,
    });
  });

  it("allows the course's instructor and admins, without recording progress", async () => {
    const { lessons, instructor, admin } = await publishedCourse();
    for (const [user, kind] of [[instructor, "OWNER"], [admin, "ADMIN"]] as const) {
      for (const url of lessonEndpoints(lessons)) expect((await user.agent.get(url)).status, url).toBe(200);
      expect((await user.agent.get(`/api/lessons/${lessons.text}`)).body.viewer).toBe(kind);
      const complete = await user.agent.post(`/api/lessons/${lessons.text}/complete`);
      expect(complete.status).toBe(403);
      expect(complete.body.error.code).toBe("NOT_A_LEARNER");
    }
  });

  it("hides lessons of unpublished courses from everyone but the owner and admins (404)", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const section = await addSection(instructor, course.id);
    const lesson = await addLesson(instructor, section.id, "TEXT");

    const student = await registerUser("STUDENT");
    expect((await student.agent.get(`/api/lessons/${lesson.id}`)).status).toBe(404);
    expect((await instructor.agent.get(`/api/lessons/${lesson.id}`)).status).toBe(200);
    expect((await (await createAdmin()).agent.get(`/api/lessons/${lesson.id}`)).status).toBe(200);
  });

  it("returns 404 for unknown or malformed lesson ids", async () => {
    const student = await registerUser("STUDENT");
    expect((await student.agent.get(`/api/lessons/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await student.agent.get("/api/lessons/not-a-uuid")).status).toBe(404);
  });
});
