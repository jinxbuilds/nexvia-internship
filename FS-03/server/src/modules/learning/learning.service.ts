import { assertLearner, loadLessonForViewer, resolveCourseViewer } from "../../lib/course-access.js";
import { conflict, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { issueIfComplete } from "../certificates/certificates.service.js";
import { courseProgress, markLessonComplete } from "../../lib/progress.js";
import { PLAYABLE_STATUSES } from "../videos/videos.service.js";
import { storage } from "../../storage/index.js";
import type { AuthUser } from "../../types/express.js";

/** The student's courses with their completion percentage. */
export async function myEnrollments(userId: string) {
  const enrollments = await prisma.enrollment.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      source: true,
      createdAt: true,
      course: { select: { id: true, slug: true, title: true, subtitle: true, category: true, level: true, instructor: { select: { id: true, name: true } } } },
    },
  });
  const certificates = await prisma.certificate.findMany({
    where: { userId },
    select: { id: true, courseId: true, code: true, issuedAt: true, storageKey: true },
  });
  return Promise.all(
    enrollments.map(async (e) => {
      const c = certificates.find((x) => x.courseId === e.course.id);
      return {
        ...e,
        progress: await courseProgress(userId, e.course.id),
        resumeLessonId: await resumeLesson(userId, e.course.id),
        certificate: c ? { id: c.id, code: c.code, issuedAt: c.issuedAt, ready: Boolean(c.storageKey) } : null,
      };
    }),
  );
}

/**
 * Where "continue" should take the student: the lesson they touched last if it is
 * still unfinished, otherwise the first unfinished lesson in course order,
 * otherwise the first lesson. Null only for a course without lessons.
 */
async function resumeLesson(userId: string, courseId: string): Promise<string | null> {
  const [lessons, lastTouched] = await Promise.all([
    prisma.lesson.findMany({
      where: { section: { courseId } },
      orderBy: [{ section: { position: "asc" } }, { position: "asc" }],
      select: { id: true, progress: { where: { userId }, select: { completedAt: true } } },
    }),
    prisma.lessonProgress.findFirst({
      where: { userId, lesson: { section: { courseId } } },
      orderBy: { updatedAt: "desc" },
      select: { lessonId: true, completedAt: true },
    }),
  ]);
  if (lastTouched && !lastTouched.completedAt) return lastTouched.lessonId;
  const firstUnfinished = lessons.find((l) => !l.progress[0]?.completedAt);
  return (firstUnfinished ?? lessons[0])?.id ?? null;
}

/** The course player: outline plus the viewer's per-lesson progress. */
export async function coursePlayer(courseId: string, user: AuthUser) {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    select: {
      id: true,
      slug: true,
      title: true,
      status: true,
      instructorId: true,
      instructor: { select: { id: true, name: true } },
      sections: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          title: true,
          position: true,
          lessons: {
            orderBy: { position: "asc" },
            select: {
              id: true,
              title: true,
              type: true,
              position: true,
              durationSeconds: true,
              progress: { where: { userId: user.id }, select: { completedAt: true, videoPositionSeconds: true } },
            },
          },
        },
      },
    },
  });
  if (!course) throw notFound("Course");
  const viewer = await resolveCourseViewer(course, user);

  const { instructorId: _instructorId, ...rest } = course;
  return {
    ...rest,
    viewer,
    sections: course.sections.map((s) => ({
      ...s,
      lessons: s.lessons.map(({ progress, ...lesson }) => ({
        ...lesson,
        completedAt: progress[0]?.completedAt ?? null,
        videoPositionSeconds: progress[0]?.videoPositionSeconds ?? 0,
      })),
    })),
    progress: viewer === "ENROLLED" ? await courseProgress(user.id, course.id) : null,
  };
}

/** One lesson's content. Quiz questions are served separately (see quizzes module). */
export async function lesson(lessonId: string, user: AuthUser) {
  const { lesson, course, viewer } = await loadLessonForViewer(lessonId, user);
  const [video, quiz, progress] = await Promise.all([
    prisma.videoAsset.findUnique({
      where: { lessonId },
      select: {
        id: true,
        lessonId: true,
        driver: true,
        storageKey: true,
        sizeBytes: true,
        status: true,
        mimeType: true,
        hlsMasterKey: true,
      },
    }),
    prisma.quiz.findUnique({ where: { lessonId }, select: { id: true, passingScore: true, _count: { select: { questions: true } } } }),
    prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId: user.id, lessonId } },
      select: { completedAt: true, videoPositionSeconds: true },
    }),
  ]);
  // Same rule as playableVideo: only stored files written by the active storage driver can be played.
  const playable = video && (PLAYABLE_STATUSES as readonly string[]).includes(video.status) && video.driver === storage.driver;
  // Signed only after loadLessonForViewer has confirmed access (enrolled student, owner or admin).
  const signed = playable ? storage.playbackUrl(video) : null;
  // HLS once READY. The signature covers the whole asset folder, so the client appends the
  // same query to every playlist and segment request (see client/src/player/hls-signing.ts).
  const hlsReady = playable && video.status === "READY" && video.hlsMasterKey;
  const hls = hlsReady ? storage.hlsPlaybackUrl(video, video.hlsMasterKey!) : null;

  return {
    id: lesson.id,
    title: lesson.title,
    type: lesson.type,
    position: lesson.position,
    durationSeconds: lesson.durationSeconds,
    textContent: lesson.textContent,
    section: { id: lesson.section.id, title: lesson.section.title },
    course: { id: course.id, slug: course.slug, title: course.title },
    viewer,
    video:
      lesson.type === "VIDEO"
        ? {
            status: video?.status ?? null,
            mimeType: video?.mimeType ?? null,
            streamUrl: signed?.url ?? (playable ? `/api/lessons/${lesson.id}/video` : null),
            streamExpiresAt: signed?.expiresAt.toISOString() ?? null,
            hlsUrl: hls?.url ?? (hlsReady ? `/api/lessons/${lesson.id}/hls/master.m3u8` : null),
          }
        : null,
    quiz: quiz ? { id: quiz.id, passingScore: quiz.passingScore, questionCount: quiz._count.questions } : null,
    progress: progress ?? { completedAt: null, videoPositionSeconds: 0 },
  };
}

export async function saveVideoPosition(lessonId: string, user: AuthUser, positionSeconds: number) {
  const { lesson, viewer } = await loadLessonForViewer(lessonId, user);
  assertLearner(viewer);
  if (lesson.type !== "VIDEO") throw conflict("Only video lessons have a playback position", "NOT_A_VIDEO_LESSON");
  return prisma.lessonProgress.upsert({
    where: { userId_lessonId: { userId: user.id, lessonId } },
    create: { userId: user.id, lessonId, videoPositionSeconds: positionSeconds },
    update: { videoPositionSeconds: positionSeconds },
    select: { lessonId: true, completedAt: true, videoPositionSeconds: true },
  });
}

export async function completeLesson(lessonId: string, user: AuthUser) {
  const { lesson, course, viewer } = await loadLessonForViewer(lessonId, user);
  assertLearner(viewer);
  if (lesson.type === "QUIZ") {
    throw conflict("A quiz lesson is completed by passing its quiz", "QUIZ_COMPLETION_REQUIRED");
  }
  const progress = await markLessonComplete(user.id, lessonId);
  // Reaching 100 % issues the certificate (queued; never fails this request).
  await issueIfComplete(user.id, course.id);
  return {
    lessonId,
    completedAt: progress.completedAt,
    courseProgress: await courseProgress(user.id, course.id),
  };
}
