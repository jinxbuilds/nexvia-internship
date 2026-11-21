import { describe, expect, it } from "vitest";
import { addLesson, addSection, createAdmin, createCourse, publishedCourse, registerUser, type TestUser } from "./helpers.js";

async function pendingCourse(instructor: TestUser) {
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  await addLesson(instructor, section.id, "TEXT");
  const res = await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`);
  expect(res.status).toBe(200);
  return course;
}

describe("admin review", () => {
  it("is admin-only", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const student = await registerUser("STUDENT");
    const course = await pendingCourse(instructor);
    for (const user of [instructor, student]) {
      expect((await user.agent.get("/api/admin/courses")).status).toBe(403);
      expect((await user.agent.post(`/api/admin/courses/${course.id}/approve`)).status).toBe(403);
      expect((await user.agent.post(`/api/admin/courses/${course.id}/reject`).send({ reason: "Not good enough here" })).status).toBe(403);
    }
  });

  it("lists the review queue and approves a course", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const admin = await createAdmin();
    const course = await pendingCourse(instructor);
    await createCourse(instructor); // a draft, not in the queue

    const queue = await admin.agent.get("/api/admin/courses");
    expect(queue.body.data.map((c: { id: string }) => c.id)).toEqual([course.id]);

    const approved = await admin.agent.post(`/api/admin/courses/${course.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("PUBLISHED");
    expect(approved.body.publishedAt).not.toBeNull();
    expect((await admin.agent.post(`/api/admin/courses/${course.id}/approve`)).status).toBe(409);
  });

  it("rejects with a reason, and the instructor can fix and resubmit", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const admin = await createAdmin();
    const course = await pendingCourse(instructor);

    expect((await admin.agent.post(`/api/admin/courses/${course.id}/reject`).send({})).status).toBe(400);
    expect((await admin.agent.post(`/api/admin/courses/${course.id}/reject`).send({ reason: "short" })).status).toBe(400);

    const rejected = await admin.agent
      .post(`/api/admin/courses/${course.id}/reject`)
      .send({ reason: "Please add a summary lesson at the end." });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: "REJECTED", rejectionReason: "Please add a summary lesson at the end." });

    const seen = await instructor.agent.get(`/api/instructor/courses/${course.id}`);
    expect(seen.body.rejectionReason).toBe("Please add a summary lesson at the end.");

    // Rejected courses are editable again.
    expect((await instructor.agent.patch(`/api/instructor/courses/${course.id}`).send({ subtitle: "Now with a summary" })).status).toBe(200);
    const resubmitted = await instructor.agent.post(`/api/instructor/courses/${course.id}/submit`);
    expect(resubmitted.body).toMatchObject({ status: "PENDING_REVIEW", rejectionReason: null });
  });

  it("cannot approve or reject a draft", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const admin = await createAdmin();
    const draft = await createCourse(instructor);
    expect((await admin.agent.post(`/api/admin/courses/${draft.id}/approve`)).status).toBe(409);
    expect((await admin.agent.post(`/api/admin/courses/${crypto.randomUUID()}/approve`)).status).toBe(404);
  });

  it("shows the admin the full course including quiz answers", async () => {
    const { admin, course } = await publishedCourse();
    const res = await admin.agent.get(`/api/admin/courses/${course.id}`);
    expect(res.status).toBe(200);
    const quizLesson = res.body.sections[0].lessons.find((l: { type: string }) => l.type === "QUIZ");
    expect(quizLesson.quiz.questions[0].options[0]).toHaveProperty("isCorrect");
  });
});
