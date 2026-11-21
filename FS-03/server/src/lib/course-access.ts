import type { Course } from "../generated/prisma/client.js";
import type { AuthUser } from "../types/express.js";
import { conflict, forbidden, notFound } from "./errors.js";
import { prisma, type Db } from "./prisma.js";

// ---------------------------------------------------------------------------
// Instructor side: a course can only be managed by the instructor who owns it.
// Another instructor's course answers 404, so its existence is not revealed.
// ---------------------------------------------------------------------------

export async function findOwnedCourse(courseId: string, userId: string, db: Db = prisma): Promise<Course> {
  const course = await db.course.findFirst({ where: { id: courseId, instructorId: userId } });
  if (!course) throw notFound("Course");
  return course;
}

/** Content is frozen while an admin reviews it. */
export function assertEditable(course: Pick<Course, "status">): void {
  if (course.status === "PENDING_REVIEW") {
    throw conflict("The course is waiting for review and cannot be edited", "COURSE_LOCKED");
  }
}

export async function findOwnedSection(sectionId: string, userId: string) {
  const section = await prisma.section.findFirst({
    where: { id: sectionId, course: { instructorId: userId } },
    include: { course: true },
  });
  if (!section) throw notFound("Section");
  return section;
}

export async function findOwnedLesson(lessonId: string, userId: string) {
  const lesson = await prisma.lesson.findFirst({
    where: { id: lessonId, section: { course: { instructorId: userId } } },
    include: { section: { include: { course: true } } },
  });
  if (!lesson) throw notFound("Lesson");
  return lesson;
}

// ---------------------------------------------------------------------------
// Learner side: who may open a course's lessons.
// ---------------------------------------------------------------------------

export type ViewerKind = "ADMIN" | "OWNER" | "ENROLLED";

/**
 * Lesson content is available to admins, the course's instructor and students
 * enrolled in the (published) course. Anyone else: 404 if the course is not
 * published, 403 if it is.
 */
export async function resolveCourseViewer(
  course: Pick<Course, "id" | "instructorId" | "status">,
  user: AuthUser,
): Promise<ViewerKind> {
  if (user.role === "ADMIN") return "ADMIN";
  if (course.instructorId === user.id) return "OWNER";
  if (course.status !== "PUBLISHED") throw notFound("Course");
  const enrollment = await prisma.enrollment.findUnique({
    where: { userId_courseId: { userId: user.id, courseId: course.id } },
    select: { id: true },
  });
  if (!enrollment) throw forbidden("Enroll in this course to access its lessons", "NOT_ENROLLED");
  return "ENROLLED";
}

const lessonWithCourse = {
  section: { select: { id: true, title: true, course: { select: { id: true, slug: true, title: true, instructorId: true, status: true } } } },
} as const;

export async function loadLessonForViewer(lessonId: string, user: AuthUser) {
  const lesson = await prisma.lesson.findUnique({ where: { id: lessonId }, include: lessonWithCourse });
  if (!lesson) throw notFound("Lesson");
  const viewer = await resolveCourseViewer(lesson.section.course, user);
  return { lesson, course: lesson.section.course, viewer };
}

/** Progress and quiz attempts are recorded for enrolled students only. */
export function assertLearner(viewer: ViewerKind): void {
  if (viewer !== "ENROLLED") {
    throw forbidden("Only enrolled students record progress and quiz attempts", "NOT_A_LEARNER");
  }
}
