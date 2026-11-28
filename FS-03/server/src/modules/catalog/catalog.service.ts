import type { Prisma } from "../../generated/prisma/client.js";
import { notFound, paymentRequired } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import type { AuthUser } from "../../types/express.js";
import type { CatalogQuery } from "./catalog.schemas.js";

const cardSelect = {
  id: true,
  slug: true,
  title: true,
  subtitle: true,
  category: true,
  level: true,
  priceCents: true,
  currency: true,
  publishedAt: true,
  instructor: { select: { id: true, name: true } },
  _count: { select: { enrollments: true } },
} as const;

const orderBy: Record<CatalogQuery["sort"], Prisma.CourseOrderByWithRelationInput[]> = {
  newest: [{ publishedAt: "desc" }, { id: "asc" }],
  price_asc: [{ priceCents: "asc" }, { id: "asc" }],
  price_desc: [{ priceCents: "desc" }, { id: "asc" }],
  title: [{ title: "asc" }, { id: "asc" }],
};

/** Published courses only. */
export async function search(q: CatalogQuery) {
  const price: Prisma.IntFilter = {};
  if (q.free === true) price.equals = 0;
  if (q.free === false) price.gt = 0;
  if (q.minPrice !== undefined) price.gte = q.minPrice;
  if (q.maxPrice !== undefined) price.lte = q.maxPrice;

  const where: Prisma.CourseWhereInput = {
    status: "PUBLISHED",
    archivedAt: null,
    ...(q.category ? { category: { equals: q.category, mode: "insensitive" } } : {}),
    ...(q.level ? { level: q.level } : {}),
    ...(Object.keys(price).length ? { priceCents: price } : {}),
    ...(q.search
      ? {
          OR: [
            { title: { contains: q.search, mode: "insensitive" } },
            { subtitle: { contains: q.search, mode: "insensitive" } },
            { description: { contains: q.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, data] = await Promise.all([
    prisma.course.count({ where }),
    prisma.course.findMany({
      where,
      select: cardSelect,
      orderBy: orderBy[q.sort],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return { data, page: q.page, pageSize: q.pageSize, total };
}

/** Categories that have at least one published course, for the catalog filter. */
export async function categories() {
  const rows = await prisma.course.groupBy({
    by: ["category"],
    where: { status: "PUBLISHED", archivedAt: null },
    _count: { _all: true },
    orderBy: { category: "asc" },
  });
  return rows.map((r) => ({ category: r.category, courses: r._count._all }));
}

/** Public course page: the outline (titles, types, durations) but no lesson content. */
export async function detail(slug: string, user: AuthUser | undefined) {
  const course = await prisma.course.findFirst({
    where: { slug, status: "PUBLISHED", archivedAt: null },
    select: {
      ...cardSelect,
      description: true,
      sections: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          title: true,
          position: true,
          lessons: {
            orderBy: { position: "asc" },
            select: { id: true, title: true, type: true, position: true, durationSeconds: true },
          },
        },
      },
    },
  });
  if (!course) throw notFound("Course");

  const enrolled = user
    ? Boolean(
        await prisma.enrollment.findUnique({
          where: { userId_courseId: { userId: user.id, courseId: course.id } },
          select: { id: true },
        }),
      )
    : false;
  return {
    ...course,
    viewer: user ? { enrolled, isInstructor: course.instructor.id === user.id } : null,
  };
}

/** Free enrollment. Paid courses are bought through Razorpay Checkout (see the payments module). */
export async function enroll(courseId: string, userId: string) {
  const course = await prisma.course.findFirst({ where: { id: courseId, status: "PUBLISHED", archivedAt: null } });
  if (!course) throw notFound("Course");

  const existing = await prisma.enrollment.findUnique({ where: { userId_courseId: { userId, courseId } } });
  if (existing) return { enrollment: existing, created: false };

  if (course.priceCents > 0) {
    throw paymentRequired("This is a paid course. Buy it through checkout (POST /api/courses/:courseId/checkout).");
  }
  const enrollment = await prisma.enrollment.create({ data: { userId, courseId, source: "FREE" } });
  return { enrollment, created: true };
}
