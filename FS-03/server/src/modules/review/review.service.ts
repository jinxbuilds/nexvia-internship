import type { CourseStatus } from "../../generated/prisma/client.js";
import { conflict, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { courseTreeInclude } from "../instructor/courses.service.js";

export function list(status: CourseStatus) {
  return prisma.course.findMany({
    where: { status },
    // Oldest submission first: a review queue.
    orderBy: [{ submittedAt: "asc" }, { createdAt: "asc" }],
    include: { instructor: { select: { id: true, name: true, email: true } }, _count: { select: { sections: true } } },
  });
}

/** The full course for review, including each quiz's questions and answers. */
export async function get(courseId: string) {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    include: {
      ...courseTreeInclude,
      sections: {
        ...courseTreeInclude.sections,
        include: {
          lessons: {
            ...courseTreeInclude.sections.include.lessons,
            include: {
              ...courseTreeInclude.sections.include.lessons.include,
              quiz: {
                include: {
                  questions: { orderBy: { position: "asc" }, include: { options: { orderBy: { position: "asc" } } } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!course) throw notFound("Course");
  return course;
}

/**
 * Status changes are conditional updates (WHERE status = PENDING_REVIEW), so two
 * admins acting at once cannot both succeed.
 */
async function decide(courseId: string, data: { status: CourseStatus; rejectionReason: string | null; publishedAt?: Date }) {
  const now = new Date();
  const { count } = await prisma.course.updateMany({
    where: { id: courseId, status: "PENDING_REVIEW" },
    data: { ...data, reviewedAt: now },
  });
  if (count === 0) {
    const exists = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true } });
    if (!exists) throw notFound("Course");
    throw conflict("Only courses waiting for review can be approved or rejected", "INVALID_STATUS");
  }
  return prisma.course.findUniqueOrThrow({ where: { id: courseId } });
}

export async function approve(courseId: string) {
  const current = await prisma.course.findUnique({ where: { id: courseId }, select: { publishedAt: true } });
  // Keep the first publication date when a course is re-approved.
  return decide(courseId, { status: "PUBLISHED", rejectionReason: null, publishedAt: current?.publishedAt ?? new Date() });
}

export function reject(courseId: string, reason: string) {
  return decide(courseId, { status: "REJECTED", rejectionReason: reason });
}
