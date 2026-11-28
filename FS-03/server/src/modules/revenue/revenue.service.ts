import { prisma } from "../../lib/prisma.js";
import { ensurePayouts, payoutTotals } from "../payouts/payouts.service.js";

/** Whose figures to report: one instructor's courses, or (null) the whole platform. */
export type RevenueScope = { instructorId: string } | null;

/** Months shown on the revenue-by-month chart, ending with the current one. */
export const REVENUE_MONTHS = 12;

interface MonthRow {
  month: string;
  sales: number;
  grossCents: number;
  platformFeeCents: number;
  instructorShareCents: number;
}

interface CourseRow {
  courseId: string;
  title: string;
  sales: number;
  grossCents: number;
  platformFeeCents: number;
  instructorShareCents: number;
  enrollments: number;
  completed: number;
}

/** First day of the month `offset` months before `now`, as YYYY-MM (UTC). */
export function monthKey(now: Date, offset: number): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Revenue and learning figures, each computed by one SQL aggregation over the real tables:
 *
 * - by month: PAID payments grouped by the month they were paid (UTC);
 * - by course: sales and amounts from PAID payments, enrollments from Enrollment, and
 *   completions = enrollments whose student completed every lesson of the course.
 *
 * Instructors see their own courses; `scope = null` is the platform view for admins. Amounts are
 * paise and add up exactly: gross = platform fee + instructor share.
 */
export async function revenueReport(scope: RevenueScope, now = new Date()) {
  const instructorId = scope?.instructorId ?? null;
  // Payouts are read from the same Payment rows, so earned = pending + held + paid reconciles.
  await ensurePayouts();

  const [payouts, monthRows, courseRows] = await Promise.all([
    payoutTotals(instructorId),
    prisma.$queryRaw<MonthRow[]>`
      SELECT to_char(date_trunc('month', p."paidAt" AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
             count(*)::int AS sales,
             COALESCE(sum(p."amountCents"), 0)::int AS "grossCents",
             COALESCE(sum(p."platformFeeCents"), 0)::int AS "platformFeeCents",
             COALESCE(sum(p."instructorShareCents"), 0)::int AS "instructorShareCents"
      FROM "Payment" p
      WHERE p.status = 'PAID'
        AND (${instructorId}::uuid IS NULL OR p."instructorId" = ${instructorId}::uuid)
      GROUP BY 1
      ORDER BY 1`,
    prisma.$queryRaw<CourseRow[]>`
      WITH scoped AS (
        SELECT c.id, c.title,
               (SELECT count(*) FROM "Lesson" l JOIN "Section" s ON s.id = l."sectionId" WHERE s."courseId" = c.id) AS lessons
        FROM "Course" c
        WHERE c.status = 'PUBLISHED'
          AND (${instructorId}::uuid IS NULL OR c."instructorId" = ${instructorId}::uuid)
      ),
      sales AS (
        SELECT p."courseId", count(*) AS sales,
               sum(p."amountCents") AS gross,
               sum(p."platformFeeCents") AS fee,
               sum(p."instructorShareCents") AS share
        FROM "Payment" p
        WHERE p.status = 'PAID'
        GROUP BY p."courseId"
      ),
      done AS (
        SELECT e."courseId", count(*) AS completed
        FROM "Enrollment" e
        JOIN scoped sc ON sc.id = e."courseId" AND sc.lessons > 0
        WHERE (
          SELECT count(*) FROM "LessonProgress" lp
          JOIN "Lesson" l ON l.id = lp."lessonId"
          JOIN "Section" s ON s.id = l."sectionId"
          WHERE lp."userId" = e."userId" AND s."courseId" = e."courseId" AND lp."completedAt" IS NOT NULL
        ) >= sc.lessons
        GROUP BY e."courseId"
      )
      SELECT sc.id AS "courseId", sc.title,
             COALESCE(sa.sales, 0)::int AS sales,
             COALESCE(sa.gross, 0)::int AS "grossCents",
             COALESCE(sa.fee, 0)::int AS "platformFeeCents",
             COALESCE(sa.share, 0)::int AS "instructorShareCents",
             (SELECT count(*) FROM "Enrollment" e WHERE e."courseId" = sc.id)::int AS enrollments,
             COALESCE(d.completed, 0)::int AS completed
      FROM scoped sc
      LEFT JOIN sales sa ON sa."courseId" = sc.id
      LEFT JOIN done d ON d."courseId" = sc.id
      ORDER BY COALESCE(sa.gross, 0) DESC, sc.title`,
  ]);

  const byMonthIndex = new Map(monthRows.map((r) => [r.month, r]));
  const byMonth = Array.from({ length: REVENUE_MONTHS }, (_, i) => {
    const month = monthKey(now, REVENUE_MONTHS - 1 - i);
    return byMonthIndex.get(month) ?? { month, sales: 0, grossCents: 0, platformFeeCents: 0, instructorShareCents: 0 };
  });

  const byCourse = courseRows.map((r) => ({
    ...r,
    completionRate: r.enrollments === 0 ? 0 : Math.round((r.completed / r.enrollments) * 1000) / 10,
  }));

  // Totals include sales of any month and of courses that are no longer published.
  const total = monthRows.reduce(
    (t, r) => ({
      sales: t.sales + r.sales,
      grossCents: t.grossCents + r.grossCents,
      platformFeeCents: t.platformFeeCents + r.platformFeeCents,
      instructorShareCents: t.instructorShareCents + r.instructorShareCents,
    }),
    { sales: 0, grossCents: 0, platformFeeCents: 0, instructorShareCents: 0 },
  );
  const enrollments = byCourse.reduce((n, c) => n + c.enrollments, 0);
  const completed = byCourse.reduce((n, c) => n + c.completed, 0);

  return {
    currency: "inr",
    scope: scope ? ("instructor" as const) : ("platform" as const),
    totals: {
      ...total,
      enrollments,
      completed,
      completionRate: enrollments === 0 ? 0 : Math.round((completed / enrollments) * 1000) / 10,
    },
    payouts,
    byMonth,
    byCourse,
  };
}
