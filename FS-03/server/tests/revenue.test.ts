import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { splitAmount } from "../src/modules/payments/payments.service.js";
import { monthKey, REVENUE_MONTHS } from "../src/modules/revenue/revenue.service.js";
import { publishedCourse, registerUser, type TestUser } from "./helpers.js";

/** Writes a settled sale straight into the database, so figures can be checked against known inputs. */
async function sale(args: { course: { id: string }; instructor: TestUser; student: TestUser; amount: number; paidAt: Date; status?: "PAID" | "CREATED" }) {
  const { platformFeeCents, instructorShareCents } = splitAmount(args.amount);
  await prisma.payment.create({
    data: {
      userId: args.student.id,
      courseId: args.course.id,
      instructorId: args.instructor.id,
      providerOrderId: `order_${crypto.randomUUID()}`,
      providerPaymentId: args.status === "CREATED" ? null : `pay_${crypto.randomUUID()}`,
      amountCents: args.amount,
      currency: "inr",
      platformFeeCents,
      instructorShareCents,
      status: args.status ?? "PAID",
      paidAt: args.status === "CREATED" ? null : args.paidAt,
    },
  });
  // Only a paid order enrolls the student.
  if (args.status === "CREATED") return;
  await prisma.enrollment.upsert({
    where: { userId_courseId: { userId: args.student.id, courseId: args.course.id } },
    create: { userId: args.student.id, courseId: args.course.id, source: "PURCHASE" },
    update: {},
  });
}

async function completeAllLessons(studentId: string, lessonIds: string[], count = lessonIds.length) {
  for (const lessonId of lessonIds.slice(0, count)) {
    await prisma.lessonProgress.create({ data: { userId: studentId, lessonId, completedAt: new Date() } });
  }
}

/** Dates inside the current and the previous month (UTC), whatever day the test runs on. */
function dates() {
  const now = new Date();
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12));
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12));
  return { now, thisMonth, lastMonth };
}

describe("revenue aggregation", () => {
  it("adds up sales by month and per course, with fee and instructor share", async () => {
    const { thisMonth, lastMonth } = dates();
    const a = await publishedCourse({ priceCents: 49_900 });
    const b = await publishedCourse({ priceCents: 10_000 });
    const [s1, s2, s3, s4] = await Promise.all([registerUser(), registerUser(), registerUser(), registerUser()]);

    // Instructor A: ₹499 (this month) and ₹499 (last month) on course A.
    await sale({ course: a.course, instructor: a.instructor, student: s1, amount: 49_900, paidAt: thisMonth });
    await sale({ course: a.course, instructor: a.instructor, student: s2, amount: 49_900, paidAt: lastMonth });
    // An unpaid order is not revenue.
    await sale({ course: a.course, instructor: a.instructor, student: s3, amount: 49_900, paidAt: thisMonth, status: "CREATED" });
    // Instructor B: one ₹100 sale this month.
    await sale({ course: b.course, instructor: b.instructor, student: s4, amount: 10_000, paidAt: thisMonth });

    const res = await a.instructor.agent.get("/api/instructor/revenue");
    expect(res.status).toBe(200);
    expect(res.body.currency).toBe("inr");
    expect(res.body.scope).toBe("instructor");

    expect(res.body.totals).toMatchObject({
      sales: 2,
      grossCents: 99_800,
      platformFeeCents: 19_960, // 2 × 9,980
      instructorShareCents: 79_840, // 2 × 39,920
    });

    expect(res.body.byMonth).toHaveLength(REVENUE_MONTHS);
    const now = new Date();
    const month = (offset: number) => res.body.byMonth.find((m: { month: string }) => m.month === monthKey(now, offset));
    expect(month(0)).toMatchObject({ sales: 1, grossCents: 49_900, instructorShareCents: 39_920 });
    expect(month(1)).toMatchObject({ sales: 1, grossCents: 49_900, instructorShareCents: 39_920 });
    expect(month(2)).toMatchObject({ sales: 0, grossCents: 0 });
    expect(res.body.byMonth.at(-1).month).toBe(monthKey(now, 0)); // oldest first, ending with this month

    // Only the instructor's own course, with the unpaid order and the other instructor's sale left out.
    expect(res.body.byCourse).toHaveLength(1);
    expect(res.body.byCourse[0]).toMatchObject({
      courseId: a.course.id,
      sales: 2,
      grossCents: 99_800,
      platformFeeCents: 19_960,
      instructorShareCents: 79_840,
      enrollments: 2,
    });
  });

  it("counts enrollments and the completion rate from real progress", async () => {
    const { thisMonth } = dates();
    const c = await publishedCourse({ priceCents: 20_000 });
    const lessons = Object.values(c.lessons); // 3 lessons
    const [done, partial, none] = await Promise.all([registerUser(), registerUser(), registerUser()]);
    for (const student of [done, partial, none]) {
      await sale({ course: c.course, instructor: c.instructor, student, amount: 20_000, paidAt: thisMonth });
    }
    await completeAllLessons(done.id, lessons); // 3/3
    await completeAllLessons(partial.id, lessons, 2); // 2/3: not complete
    // An unfinished lesson (no completedAt) does not count either.
    await prisma.lessonProgress.create({ data: { userId: none.id, lessonId: lessons[0]!, videoPositionSeconds: 30 } });

    const res = await c.instructor.agent.get("/api/instructor/revenue");
    expect(res.body.byCourse[0]).toMatchObject({ enrollments: 3, completed: 1, completionRate: 33.3 });
    expect(res.body.totals).toMatchObject({ enrollments: 3, completed: 1, completionRate: 33.3, sales: 3, grossCents: 60_000 });
  });

  it("a course without enrollments reports zeros, not a division error", async () => {
    const c = await publishedCourse({ priceCents: 20_000 });
    const res = await c.instructor.agent.get("/api/instructor/revenue");
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({
      sales: 0,
      grossCents: 0,
      platformFeeCents: 0,
      instructorShareCents: 0,
      enrollments: 0,
      completed: 0,
      completionRate: 0,
    });
    expect(res.body.byCourse[0]).toMatchObject({ sales: 0, enrollments: 0, completionRate: 0 });
  });

  it("gives the admin the platform totals across every instructor", async () => {
    const { thisMonth } = dates();
    const a = await publishedCourse({ priceCents: 49_900 });
    const b = await publishedCourse({ priceCents: 10_000 });
    const [s1, s2] = await Promise.all([registerUser(), registerUser()]);
    await sale({ course: a.course, instructor: a.instructor, student: s1, amount: 49_900, paidAt: thisMonth });
    await sale({ course: b.course, instructor: b.instructor, student: s2, amount: 10_000, paidAt: thisMonth });

    const res = await a.admin.agent.get("/api/admin/revenue");
    expect(res.status).toBe(200);
    expect(res.body.scope).toBe("platform");
    expect(res.body.totals).toMatchObject({
      sales: 2,
      grossCents: 59_900,
      platformFeeCents: 11_980, // 9,980 + 2,000
      instructorShareCents: 47_920, // 39,920 + 8,000
      enrollments: 2,
    });
    expect(res.body.byCourse.map((c: { courseId: string }) => c.courseId)).toEqual([a.course.id, b.course.id]); // highest revenue first
    const month0 = res.body.byMonth.at(-1);
    expect(month0).toMatchObject({ sales: 2, grossCents: 59_900 });
    expect(res.body.totals.platformFeeCents + res.body.totals.instructorShareCents).toBe(res.body.totals.grossCents);
  });

  it("is limited to the right roles", async () => {
    const c = await publishedCourse();
    const student = await registerUser("STUDENT");
    expect((await student.agent.get("/api/instructor/revenue")).status).toBe(403);
    expect((await student.agent.get("/api/admin/revenue")).status).toBe(403);
    expect((await c.instructor.agent.get("/api/admin/revenue")).status).toBe(403);
    expect((await c.admin.agent.get("/api/instructor/revenue")).status).toBe(403);
  });
});
