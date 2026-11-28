import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { splitAmount } from "../src/modules/payments/payments.service.js";
import { createAdmin, createCourse, publishedCourse, registerUser } from "./helpers.js";

describe("admin course management", () => {
  it("is admin-only", async () => {
    const { instructor, course } = await publishedCourse();
    const student = await registerUser("STUDENT");
    for (const user of [instructor, student]) {
      expect((await user.agent.get("/api/admin/manage/courses")).status).toBe(403);
      expect((await user.agent.patch(`/api/admin/manage/courses/${course.id}`).send({ title: "Hijacked title" })).status).toBe(403);
      expect((await user.agent.delete(`/api/admin/manage/courses/${course.id}`)).status).toBe(403);
    }
    const admin = await createAdmin();
    expect((await admin.agent.patch(`/api/admin/manage/courses/${crypto.randomUUID()}`).send({ title: "Nothing here" })).status).toBe(404);
  });

  it("lists every status and searches by title", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const admin = await createAdmin();
    const draft = await createCourse(instructor, { title: "Zebra-quartz draft" });
    const { course } = await publishedCourse();
    const found = await admin.agent.get("/api/admin/manage/courses?search=zebra-QUARTZ");
    expect(found.body.data.map((c: { id: string }) => c.id)).toEqual([draft.id]);
    const all = await admin.agent.get("/api/admin/manage/courses");
    expect(all.body.data.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining([draft.id, course.id]));
  });

  it("edits a published course and audits it; a price change leaves past payments alone", async () => {
    const { instructor, admin, course } = await publishedCourse({ priceCents: 49_900 });
    const student = await registerUser("STUDENT");
    const { platformFeeCents, instructorShareCents } = splitAmount(49_900);
    const past = await prisma.payment.create({
      data: {
        userId: student.id,
        courseId: course.id,
        instructorId: instructor.id,
        providerOrderId: `order_${crypto.randomUUID()}`,
        providerPaymentId: `pay_${crypto.randomUUID()}`,
        amountCents: 49_900,
        currency: "inr",
        platformFeeCents,
        instructorShareCents,
        status: "PAID",
        paidAt: new Date(),
      },
    });

    expect((await admin.agent.patch(`/api/admin/manage/courses/${course.id}`).send({})).status).toBe(400);
    expect((await admin.agent.patch(`/api/admin/manage/courses/${course.id}`).send({ priceCents: 50 })).status).toBe(400);
    expect((await admin.agent.patch(`/api/admin/manage/courses/${course.id}`).send({ status: "DRAFT" })).status).toBe(400);

    // A partial edit leaves every other field alone (price included).
    const partial = await admin.agent.patch(`/api/admin/manage/courses/${course.id}`).send({ description: "Only the description" });
    expect(partial.body).toMatchObject({ description: "Only the description", priceCents: 49_900, level: "BEGINNER" });

    const res = await admin.agent
      .patch(`/api/admin/manage/courses/${course.id}`)
      .send({ title: "Renamed by admin", description: "New description", category: "Design", priceCents: 99_900 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: "Renamed by admin", category: "Design", priceCents: 99_900, status: "PUBLISHED" });

    expect(await prisma.payment.findUniqueOrThrow({ where: { id: past.id } })).toMatchObject({
      amountCents: 49_900,
      platformFeeCents,
      instructorShareCents,
    });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entity: "Course", entityId: course.id, action: "course.edit" }, orderBy: { createdAt: "desc" } });
    expect(log.actorId).toBe(admin.id);
    expect(log.before).toMatchObject({ priceCents: 49_900 });
    expect(log.after).toMatchObject({ priceCents: 99_900, title: "Renamed by admin" });
  });

  it("deletes a course with no enrollments or payments", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const admin = await createAdmin();
    const course = await createCourse(instructor);
    const res = await admin.agent.delete(`/api/admin/manage/courses/${course.id}`);
    expect(res.body).toEqual({ result: "deleted" });
    expect(await prisma.course.findUnique({ where: { id: course.id } })).toBeNull();
    expect(await prisma.auditLog.count({ where: { entityId: course.id, action: "course.delete", actorId: admin.id } })).toBe(1);
  });

  it("archives a course that has enrollments: hidden from the catalog, students keep access", async () => {
    const { admin, course } = await publishedCourse();
    const student = await registerUser("STUDENT");
    expect((await student.agent.post(`/api/courses/${course.id}/enroll`)).status).toBe(201);

    const res = await admin.agent.delete(`/api/admin/manage/courses/${course.id}`);
    expect(res.body).toEqual({ result: "archived" });
    expect(await prisma.course.findUnique({ where: { id: course.id } })).toMatchObject({ status: "PUBLISHED" });

    const catalog = await student.agent.get("/api/courses").query({ search: course.title });
    expect(catalog.body.data.map((c: { id: string }) => c.id)).not.toContain(course.id);
    expect((await student.agent.get(`/api/courses/${course.slug}`)).status).toBe(404);
    expect((await (await registerUser("STUDENT")).agent.post(`/api/courses/${course.id}/enroll`)).status).toBe(404);
    expect(await prisma.auditLog.count({ where: { entityId: course.id, action: "course.archive" } })).toBe(1);
  });
});
