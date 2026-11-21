import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { app, createAdmin, createCourse, publishedCourse, registerUser } from "./helpers.js";

/** Publishes catalog fixtures directly; the review flow itself is covered in review.test.ts. */
async function seedCatalog() {
  const instructor = await registerUser("INSTRUCTOR", "Ada Teacher");
  const make = async (title: string, extra: Record<string, unknown>, status: "PUBLISHED" | "DRAFT" = "PUBLISHED") => {
    const course = await createCourse(instructor, { title, ...extra });
    await prisma.course.update({ where: { id: course.id }, data: { status, publishedAt: status === "PUBLISHED" ? new Date() : null } });
    return course;
  };
  await make("Intro to TypeScript", { category: "Programming", level: "BEGINNER", priceCents: 0 });
  await make("Advanced React Patterns", { category: "Programming", level: "ADVANCED", priceCents: 4999 });
  await make("Watercolour Basics", { category: "Art", level: "BEGINNER", priceCents: 1500, description: "Learn brush control and typescript-free painting." });
  await make("Secret Draft Course", { category: "Programming" }, "DRAFT");
  return instructor;
}

const titles = (body: { data: { title: string }[] }) => body.data.map((c) => c.title).sort();

describe("public catalog", () => {
  it("lists only published courses, without a session", async () => {
    await seedCatalog();
    const res = await request(app).get("/api/courses");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(titles(res.body)).not.toContain("Secret Draft Course");
    expect(res.body.data[0].instructor).toEqual({ id: expect.any(String), name: "Ada Teacher" });
  });

  it("searches title and description case-insensitively", async () => {
    await seedCatalog();
    const res = await request(app).get("/api/courses").query({ search: "TYPESCRIPT" });
    expect(titles(res.body)).toEqual(["Intro to TypeScript", "Watercolour Basics"]);
  });

  it("filters by category, level, free and price range", async () => {
    await seedCatalog();
    const q = (query: Record<string, string>) => request(app).get("/api/courses").query(query);
    expect(titles((await q({ category: "art" })).body)).toEqual(["Watercolour Basics"]);
    expect(titles((await q({ level: "ADVANCED" })).body)).toEqual(["Advanced React Patterns"]);
    expect(titles((await q({ free: "true" })).body)).toEqual(["Intro to TypeScript"]);
    expect(titles((await q({ free: "false" })).body)).toEqual(["Advanced React Patterns", "Watercolour Basics"]);
    expect(titles((await q({ minPrice: "1000", maxPrice: "2000" })).body)).toEqual(["Watercolour Basics"]);
    expect((await q({ minPrice: "5000", maxPrice: "10" })).status).toBe(400);
  });

  it("sorts and paginates", async () => {
    await seedCatalog();
    const res = await request(app).get("/api/courses").query({ sort: "price_desc", pageSize: "2", page: "1" });
    expect(res.body.data.map((c: { priceCents: number }) => c.priceCents)).toEqual([4999, 1500]);
    const page2 = await request(app).get("/api/courses").query({ sort: "price_desc", pageSize: "2", page: "2" });
    expect(page2.body.data.map((c: { priceCents: number }) => c.priceCents)).toEqual([0]);
  });

  it("lists categories of published courses", async () => {
    await seedCatalog();
    const res = await request(app).get("/api/courses/categories");
    expect(res.body.data).toEqual([
      { category: "Art", courses: 1 },
      { category: "Programming", courses: 2 },
    ]);
  });

  it("shows a published course's outline without lesson content, and 404s drafts", async () => {
    const { course } = await publishedCourse();
    const res = await request(app).get(`/api/courses/${course.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.viewer).toBeNull();
    const lessons = res.body.sections[0].lessons;
    expect(lessons).toHaveLength(3);
    for (const lesson of lessons) expect(Object.keys(lesson).sort()).toEqual(["durationSeconds", "id", "position", "title", "type"]);

    const instructor = await registerUser("INSTRUCTOR");
    const draft = await createCourse(instructor);
    expect((await request(app).get(`/api/courses/${draft.slug}`)).status).toBe(404);
  });
});

describe("enrollment", () => {
  it("enrolls a student in a free course (idempotently)", async () => {
    const { course } = await publishedCourse();
    const student = await registerUser("STUDENT");
    expect((await student.agent.post(`/api/courses/${course.id}/enroll`)).status).toBe(201);
    expect((await student.agent.post(`/api/courses/${course.id}/enroll`)).status).toBe(200);
    expect(await prisma.enrollment.count({ where: { userId: student.id } })).toBe(1);

    const detail = await student.agent.get(`/api/courses/${course.slug}`);
    expect(detail.body.viewer).toEqual({ enrolled: true, isInstructor: false });
  });

  it("answers 402 for a paid course instead of pretending to enroll", async () => {
    const { course } = await publishedCourse({ priceCents: 2500 });
    const student = await registerUser("STUDENT");
    const res = await student.agent.post(`/api/courses/${course.id}/enroll`);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("PAYMENT_REQUIRED");
    expect(await prisma.enrollment.count()).toBe(0);
  });

  it("only lets students enroll, and only in published courses", async () => {
    const { course } = await publishedCourse();
    expect((await request(app).post(`/api/courses/${course.id}/enroll`)).status).toBe(401);
    const instructor = await registerUser("INSTRUCTOR");
    expect((await instructor.agent.post(`/api/courses/${course.id}/enroll`)).status).toBe(403);
    const admin = await createAdmin();
    expect((await admin.agent.post(`/api/courses/${course.id}/enroll`)).status).toBe(403);

    const draft = await createCourse(instructor);
    const student = await registerUser("STUDENT");
    expect((await student.agent.post(`/api/courses/${draft.id}/enroll`)).status).toBe(404);
  });
});
