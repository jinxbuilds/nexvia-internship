import { z } from "zod";
import { findOwnedCourse, resolveCourseViewer } from "../../lib/course-access.js";
import { conflict, forbidden, HttpError, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import type { AuthUser } from "../../types/express.js";
import { createJoinToken, roomControl, type LiveRole } from "./livekit.js";

export const createSessionSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
  scheduledAt: z.iso.datetime({ offset: true }),
});

const sessionSelect = {
  id: true,
  title: true,
  scheduledAt: true,
  status: true,
  startedAt: true,
  endedAt: true,
  courseId: true,
  course: { select: { id: true, slug: true, title: true } },
} as const;

const OPEN_STATUSES = ["SCHEDULED", "LIVE"] as const;

/** All of a course's sessions, newest first, for the instructor who owns it. */
export async function listForInstructor(courseId: string, user: AuthUser) {
  await findOwnedCourse(courseId, user.id);
  return prisma.liveSession.findMany({ where: { courseId }, orderBy: { scheduledAt: "desc" }, select: sessionSelect });
}

export async function schedule(courseId: string, user: AuthUser, input: z.infer<typeof createSessionSchema>) {
  const course = await findOwnedCourse(courseId, user.id);
  if (course.status !== "PUBLISHED") {
    throw conflict("Only a published course can have live classes", "COURSE_NOT_PUBLISHED");
  }
  const id = crypto.randomUUID();
  return prisma.liveSession.create({
    data: { id, courseId, title: input.title, scheduledAt: new Date(input.scheduledAt), roomName: `fs03-live-${id}` },
    select: sessionSelect,
  });
}

async function findOwnedSession(sessionId: string, userId: string) {
  const session = await prisma.liveSession.findFirst({ where: { id: sessionId, course: { instructorId: userId } } });
  if (!session) throw notFound("Live session");
  return session;
}

export async function start(sessionId: string, user: AuthUser) {
  await findOwnedSession(sessionId, user.id);
  // Compare-and-set, so two clicks (or two tabs) cannot both win.
  const { count } = await prisma.liveSession.updateMany({
    where: { id: sessionId, status: "SCHEDULED" },
    data: { status: "LIVE", startedAt: new Date() },
  });
  if (count === 0) throw conflict("Only a scheduled session can be started", "INVALID_STATE");
  return prisma.liveSession.findUniqueOrThrow({ where: { id: sessionId }, select: sessionSelect });
}

/** Ends a LIVE session: the room is deleted first (everyone is disconnected), then the state changes. */
export async function end(sessionId: string, user: AuthUser) {
  const session = await findOwnedSession(sessionId, user.id);
  if (session.status !== "LIVE") throw conflict("Only a live session can be ended", "INVALID_STATE");
  try {
    await roomControl().deleteRoom(session.roomName);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Leave the session LIVE so the instructor can try again.
    logger.error({ err, sessionId }, "could not delete the LiveKit room");
    throw new HttpError(502, "ROOM_DELETE_FAILED", "Could not close the room. Try ending the class again.");
  }
  const { count } = await prisma.liveSession.updateMany({
    where: { id: sessionId, status: "LIVE" },
    data: { status: "ENDED", endedAt: new Date() },
  });
  if (count === 0) throw conflict("Only a live session can be ended", "INVALID_STATE");
  return prisma.liveSession.findUniqueOrThrow({ where: { id: sessionId }, select: sessionSelect });
}

/** A session that never started can be cancelled; a live or finished one is kept. */
export async function cancel(sessionId: string, user: AuthUser) {
  await findOwnedSession(sessionId, user.id);
  const { count } = await prisma.liveSession.deleteMany({ where: { id: sessionId, status: "SCHEDULED" } });
  if (count === 0) throw conflict("Only a scheduled session can be cancelled", "INVALID_STATE");
}

/** Upcoming and live sessions of one course, for enrolled students (and the instructor or an admin previewing). */
export async function openForCourse(courseId: string, user: AuthUser) {
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { id: true, instructorId: true, status: true } });
  if (!course) throw notFound("Course");
  await resolveCourseViewer(course, user);
  return prisma.liveSession.findMany({
    where: { courseId, status: { in: [...OPEN_STATUSES] } },
    orderBy: [{ scheduledAt: "asc" }],
    select: sessionSelect,
  });
}

/** Upcoming and live sessions across the student's enrolled courses (dashboard). */
export async function openForStudent(userId: string) {
  return prisma.liveSession.findMany({
    where: { status: { in: [...OPEN_STATUSES] }, course: { enrollments: { some: { userId } } } },
    orderBy: [{ scheduledAt: "asc" }],
    select: sessionSelect,
  });
}

/**
 * Join token. Only two kinds of user may join, and only while the session is LIVE:
 * the course's own instructor (publishes) and a student enrolled in the course (watches, chats).
 * Everyone else, admins included, gets 403.
 */
export async function joinToken(sessionId: string, user: AuthUser) {
  const session = await prisma.liveSession.findUnique({
    where: { id: sessionId },
    select: { id: true, title: true, status: true, roomName: true, course: { select: { id: true, instructorId: true } } },
  });
  if (!session) throw notFound("Live session");

  let role: LiveRole | null = null;
  if (user.role === "INSTRUCTOR" && session.course.instructorId === user.id) {
    role = "INSTRUCTOR";
  } else if (user.role === "STUDENT") {
    const enrollment = await prisma.enrollment.findUnique({
      where: { userId_courseId: { userId: user.id, courseId: session.course.id } },
      select: { id: true },
    });
    if (enrollment) role = "STUDENT";
  }
  if (!role) throw forbidden("You are not part of this live class", "NOT_IN_CLASS");
  if (session.status !== "LIVE") {
    const message = session.status === "ENDED" ? "This live class has ended" : "This live class has not started yet";
    throw forbidden(message, "SESSION_NOT_LIVE");
  }

  const { token, url } = await createJoinToken({ roomName: session.roomName, role, userId: user.id, name: user.name });
  return { token, url, role, title: session.title, courseId: session.course.id };
}
