import argon2 from "argon2";
import request from "supertest";
import { expect } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";

export const app = createApp({ authRateLimit: { windowMs: 60_000, limit: 10_000 } });

export type Agent = ReturnType<typeof request.agent>;

let counter = 0;
export const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export const PASSWORD = "correct-horse-battery";

export interface TestUser {
  agent: Agent;
  id: string;
  email: string;
  name: string;
}

/** Registers a user through the API; the returned agent keeps the session cookie. */
export async function registerUser(role: "STUDENT" | "INSTRUCTOR" = "STUDENT", name = role.toLowerCase()): Promise<TestUser> {
  const agent = request.agent(app);
  const email = `${name.replace(/\W+/g, "")}.${unique()}@example.test`;
  const res = await agent.post("/api/auth/register").send({ email, name, password: PASSWORD, role });
  expect(res.status).toBe(201);
  return { agent, id: res.body.id, email, name };
}

/** Admins cannot register through the API, so tests create them directly (as the seed does). */
export async function createAdmin(): Promise<TestUser> {
  const email = `admin.${unique()}@example.test`;
  const user = await prisma.user.create({
    data: { email, name: "Admin", role: "ADMIN", passwordHash: await argon2.hash(PASSWORD) },
  });
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/login").send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, id: user.id, email, name: user.name };
}

export async function createCourse(instructor: TestUser, body: Record<string, unknown> = {}) {
  const res = await instructor.agent.post("/api/instructor/courses").send({
    title: `Course ${unique()}`,
    description: "A course used in tests.",
    category: "Programming",
    ...body,
  });
  expect(res.status).toBe(201);
  return res.body as { id: string; slug: string; title: string; status: string };
}

export async function addSection(instructor: TestUser, courseId: string, title = "Section") {
  const res = await instructor.agent.post(`/api/instructor/courses/${courseId}/sections`).send({ title });
  expect(res.status).toBe(201);
  return res.body as { id: string; position: number };
}

export async function addLesson(
  instructor: TestUser,
  sectionId: string,
  type: "TEXT" | "VIDEO" | "QUIZ",
  body: Record<string, unknown> = {},
) {
  const res = await instructor.agent.post(`/api/instructor/sections/${sectionId}/lessons`).send({
    title: `${type} lesson ${unique()}`,
    type,
    ...(type === "TEXT" ? { textContent: "Lesson body." } : {}),
    ...body,
  });
  expect(res.status).toBe(201);
  return res.body as { id: string; position: number; type: string };
}

/** Three questions, one of each type, with distinctive option texts. */
export const SAMPLE_QUIZ = {
  passingScore: 60,
  questions: [
    {
      type: "SINGLE",
      prompt: "Which keyword declares a constant?",
      options: [
        { text: "var", isCorrect: false },
        { text: "const", isCorrect: true },
        { text: "let", isCorrect: false },
      ],
    },
    {
      type: "MULTIPLE",
      prompt: "Which are primitive types?",
      options: [
        { text: "string", isCorrect: true },
        { text: "object", isCorrect: false },
        { text: "number", isCorrect: true },
        { text: "array", isCorrect: false },
      ],
    },
    {
      type: "TRUE_FALSE",
      prompt: "TypeScript is a superset of JavaScript.",
      options: [
        { text: "True", isCorrect: true },
        { text: "False", isCorrect: false },
      ],
    },
  ],
};

export interface SavedQuiz {
  id: string;
  passingScore: number;
  questions: { id: string; type: string; options: { id: string; text: string; isCorrect: boolean }[] }[];
}

export async function saveQuiz(instructor: TestUser, lessonId: string, quiz: object = SAMPLE_QUIZ) {
  const res = await instructor.agent.put(`/api/instructor/lessons/${lessonId}/quiz`).send(quiz);
  expect(res.status).toBe(200);
  return res.body as SavedQuiz;
}

/** Answers that pick exactly the correct options (or exactly the wrong ones). */
export function answersFor(quiz: SavedQuiz, pick: "correct" | "wrong") {
  return quiz.questions.map((q) => ({
    questionId: q.id,
    optionIds: q.options
      .filter((o) => (pick === "correct" ? o.isCorrect : !o.isCorrect))
      .map((o) => o.id)
      .slice(0, q.type === "MULTIPLE" ? undefined : 1),
  }));
}

/** A minimal buffer with an MP4 "ftyp" header; enough for signature checks and Range tests. */
export function fakeMp4(size = 4096): Buffer {
  const buf = Buffer.alloc(size);
  buf.writeUInt32BE(24, 0);
  buf.write("ftypisom", 4, "latin1");
  for (let i = 12; i < size; i++) buf[i] = i % 251;
  return buf;
}

/** Stands in for the browser's PUT to an external storage URL (S3 driver tests set this). */
type DirectUploader = (target: { url: string; headers: Record<string, string> }, file: Buffer) => Promise<void>;
let directUploader: DirectUploader | null = null;
export function setDirectUploader(uploader: DirectUploader | null) {
  directUploader = uploader;
}

/**
 * Uploads a video the way the client does: register, send the bytes to the returned
 * target, then confirm via `completeUrl` when the driver has one (S3).
 */
export async function uploadVideo(instructor: TestUser, lessonId: string, file = fakeMp4()) {
  const created = await instructor.agent
    .post(`/api/instructor/lessons/${lessonId}/video`)
    .send({ fileName: "intro.mp4", mimeType: "video/mp4", sizeBytes: file.length });
  expect(created.status).toBe(201);
  const { upload } = created.body;
  if (upload.completeUrl) {
    if (!directUploader) throw new Error("This storage driver needs setDirectUploader()");
    await directUploader(upload, file);
    const done = await instructor.agent.post(upload.completeUrl);
    expect(done.status).toBe(200);
  } else {
    const put = await instructor.agent.put(upload.url).set("Content-Type", "video/mp4").send(file);
    expect(put.status).toBe(200);
  }
  return { assetId: created.body.asset.id as string, file };
}

/**
 * A published course with one section holding a TEXT, a VIDEO (uploaded) and a
 * QUIZ lesson, approved by an admin.
 */
export async function publishedCourse(options: { priceCents?: number } = {}) {
  const instructor = await registerUser("INSTRUCTOR");
  const admin = await createAdmin();
  const course = await createCourse(instructor, { priceCents: options.priceCents ?? 0 });
  const section = await addSection(instructor, course.id);
  const text = await addLesson(instructor, section.id, "TEXT");
  const video = await addLesson(instructor, section.id, "VIDEO");
  const quizLesson = await addLesson(instructor, section.id, "QUIZ");
  const { file } = await uploadVideo(instructor, video.id);
  const quiz = await saveQuiz(instructor, quizLesson.id);

  expect((await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`)).status).toBe(200);
  expect((await admin.agent.post(`/api/admin/courses/${course.id}/approve`)).status).toBe(200);

  return {
    instructor,
    admin,
    course,
    section,
    lessons: { text: text.id, video: video.id, quiz: quizLesson.id },
    quiz,
    videoFile: file,
  };
}

export async function enroll(student: TestUser, courseId: string) {
  const res = await student.agent.post(`/api/courses/${courseId}/enroll`);
  expect(res.status).toBe(201);
}
