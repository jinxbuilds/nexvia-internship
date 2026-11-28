import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { addLesson, addSection, app, createAdmin, createCourse, registerUser, saveQuiz, uploadVideo } from "./helpers.js";

describe("instructor courses: roles and ownership", () => {
  it("requires a session and the INSTRUCTOR role", async () => {
    expect((await request(app).get("/api/instructor/courses")).status).toBe(401);
    const student = await registerUser("STUDENT");
    expect((await student.agent.get("/api/instructor/courses")).status).toBe(403);
    expect((await student.agent.post("/api/instructor/courses").send({ title: "Nope" })).status).toBe(403);
    const admin = await createAdmin();
    expect((await admin.agent.get("/api/instructor/courses")).status).toBe(403);
  });

  it("creates a draft course owned by the caller", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor, { priceCents: 1999 });
    expect(course).toMatchObject({ status: "DRAFT", instructorId: instructor.id, priceCents: 1999 });
    const list = await instructor.agent.get("/api/instructor/courses");
    expect(list.body.data.map((c: { id: string }) => c.id)).toEqual([course.id]);
  });

  it("hides another instructor's course, sections and lessons (404)", async () => {
    const owner = await registerUser("INSTRUCTOR");
    const other = await registerUser("INSTRUCTOR");
    const course = await createCourse(owner);
    const section = await addSection(owner, course.id);
    const lesson = await addLesson(owner, section.id, "QUIZ");

    const attempts = [
      other.agent.get(`/api/instructor/courses/${course.id}`),
      other.agent.patch(`/api/instructor/courses/${course.id}`).send({ title: "Hijacked" }),
      other.agent.delete(`/api/instructor/courses/${course.id}`),
      other.agent.post(`/api/instructor/courses/${course.id}/submit`),
      other.agent.post(`/api/instructor/courses/${course.id}/sections`).send({ title: "X" }),
      other.agent.put(`/api/instructor/courses/${course.id}/sections/order`).send({ sectionIds: [section.id] }),
      other.agent.patch(`/api/instructor/sections/${section.id}`).send({ title: "X" }),
      other.agent.delete(`/api/instructor/sections/${section.id}`),
      other.agent.post(`/api/instructor/sections/${section.id}/lessons`).send({ title: "X", type: "TEXT" }),
      other.agent.patch(`/api/instructor/lessons/${lesson.id}`).send({ title: "X" }),
      other.agent.delete(`/api/instructor/lessons/${lesson.id}`),
      other.agent.get(`/api/instructor/lessons/${lesson.id}/quiz`),
      other.agent.put(`/api/instructor/lessons/${lesson.id}/quiz`).send({ questions: [] }),
      other.agent.post(`/api/instructor/lessons/${lesson.id}/video`).send({ fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: 10 }),
    ];
    for (const res of await Promise.all(attempts)) expect(res.status).toBe(404);

    const unchanged = await owner.agent.get(`/api/instructor/courses/${course.id}`);
    expect(unchanged.body.title).toBe(course.title);
  });

  it("validates course input", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const res = await instructor.agent.post("/api/instructor/courses").send({ title: "x", priceCents: -1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("sections and lessons", () => {
  it("appends positions and reorders sections and lessons", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const s1 = await addSection(instructor, course.id, "One");
    const s2 = await addSection(instructor, course.id, "Two");
    const s3 = await addSection(instructor, course.id, "Three");
    expect([s1.position, s2.position, s3.position]).toEqual([0, 1, 2]);

    const reordered = await instructor.agent
      .put(`/api/instructor/courses/${course.id}/sections/order`)
      .send({ sectionIds: [s3.id, s1.id, s2.id] });
    expect(reordered.status).toBe(200);
    expect(reordered.body.data.map((s: { title: string }) => s.title)).toEqual(["Three", "One", "Two"]);

    const a = await addLesson(instructor, s1.id, "TEXT", { title: "A" });
    const b = await addLesson(instructor, s1.id, "TEXT", { title: "B" });
    const lessons = await instructor.agent
      .put(`/api/instructor/sections/${s1.id}/lessons/order`)
      .send({ lessonIds: [b.id, a.id] });
    expect(lessons.body.data.map((l: { title: string; position: number }) => [l.title, l.position])).toEqual([
      ["B", 0],
      ["A", 1],
    ]);
  });

  it("rejects an order that is not exactly the current set", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const s1 = await addSection(instructor, course.id);
    const s2 = await addSection(instructor, course.id);
    const bad = [[s1.id], [s1.id, s1.id], [s1.id, s2.id, crypto.randomUUID()]];
    for (const sectionIds of bad) {
      const res = await instructor.agent.put(`/api/instructor/courses/${course.id}/sections/order`).send({ sectionIds });
      expect(res.status).toBe(400);
    }
  });

  it("closes the gap when a section or lesson is deleted", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const s1 = await addSection(instructor, course.id);
    await addSection(instructor, course.id);
    const s3 = await addSection(instructor, course.id);
    expect((await instructor.agent.delete(`/api/instructor/sections/${s1.id}`)).status).toBe(204);

    const tree = await instructor.agent.get(`/api/instructor/courses/${course.id}`);
    expect(tree.body.sections.map((s: { position: number }) => s.position)).toEqual([0, 1]);
    expect(tree.body.sections[1].id).toBe(s3.id);
  });

  it("does not allow changing a lesson's type", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const section = await addSection(instructor, course.id);
    const lesson = await addLesson(instructor, section.id, "TEXT");
    const res = await instructor.agent.patch(`/api/instructor/lessons/${lesson.id}`).send({ type: "VIDEO" });
    expect(res.status).toBe(400);
  });
});

describe("submission", () => {
  it("lists what blocks an incomplete course from review", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const empty = await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`);
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe("COURSE_INCOMPLETE");

    const section = await addSection(instructor, course.id);
    await addLesson(instructor, section.id, "VIDEO");
    await addLesson(instructor, section.id, "QUIZ");
    await addLesson(instructor, section.id, "TEXT", { textContent: "  " });
    const res = await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`);
    expect(res.status).toBe(422);
    const messages = res.body.error.details.map((d: { message: string }) => d.message).join(" | ");
    expect(messages).toContain("no uploaded video");
    expect(messages).toContain("no questions");
    expect(messages).toContain("no content");
  });

  it("submits a complete course and locks it while pending", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const section = await addSection(instructor, course.id);
    const video = await addLesson(instructor, section.id, "VIDEO");
    const quiz = await addLesson(instructor, section.id, "QUIZ");
    await uploadVideo(instructor, video.id);
    await saveQuiz(instructor, quiz.id);

    const submitted = await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`);
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe("PENDING_REVIEW");

    const edits = await Promise.all([
      instructor.agent.patch(`/api/instructor/courses/${course.id}`).send({ title: "Changed title" }),
      instructor.agent.post(`/api/instructor/courses/${course.id}/sections`).send({ title: "New" }),
      instructor.agent.patch(`/api/instructor/lessons/${video.id}`).send({ title: "New" }),
      instructor.agent.put(`/api/instructor/lessons/${quiz.id}/quiz`).send({ questions: [] }),
    ]);
    for (const res of edits) expect(res.status).toBe(409);
    expect((await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`)).status).toBe(409);
  });

  it("accepts a video that is still processing or whose processing failed (the original plays)", async () => {
    for (const status of ["PROCESSING", "FAILED"] as const) {
      const instructor = await registerUser("INSTRUCTOR");
      const course = await createCourse(instructor);
      const section = await addSection(instructor, course.id);
      const video = await addLesson(instructor, section.id, "VIDEO");
      const { assetId } = await uploadVideo(instructor, video.id);
      await prisma.videoAsset.update({ where: { id: assetId }, data: { status } });
      const submitted = await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`);
      expect(submitted.status, status).toBe(200);
    }
  });

  it("deletes a draft course", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const draft = await createCourse(instructor);
    expect((await instructor.agent.delete(`/api/instructor/courses/${draft.id}`)).status).toBe(204);
    expect((await instructor.agent.get(`/api/instructor/courses/${draft.id}`)).status).toBe(404);
  });
});

describe("partial course updates", () => {
  it("keep the price and level the caller did not send", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor, { priceCents: 1999, level: "ADVANCED" });
    const res = await instructor.agent.patch(`/api/instructor/courses/${course.id}`).send({ subtitle: "New subtitle" });
    expect(res.body).toMatchObject({ subtitle: "New subtitle", priceCents: 1999, level: "ADVANCED" });
  });
});
