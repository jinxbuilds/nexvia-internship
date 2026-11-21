import { prisma, type Db } from "./prisma.js";

export interface CourseProgress {
  completedLessons: number;
  totalLessons: number;
  /** Whole percent, rounded down so 100 means every lesson is complete. */
  percent: number;
}

export async function courseProgress(userId: string, courseId: string, db: Db = prisma): Promise<CourseProgress> {
  const [totalLessons, completedLessons] = await Promise.all([
    db.lesson.count({ where: { section: { courseId } } }),
    db.lessonProgress.count({
      where: { userId, completedAt: { not: null }, lesson: { section: { courseId } } },
    }),
  ]);
  const percent = totalLessons === 0 ? 0 : Math.floor((completedLessons / totalLessons) * 100);
  return { completedLessons, totalLessons, percent };
}

/** Marks a lesson complete; keeps the original completion time if already complete. */
export async function markLessonComplete(userId: string, lessonId: string, db: Db = prisma) {
  const existing = await db.lessonProgress.findUnique({ where: { userId_lessonId: { userId, lessonId } } });
  if (existing?.completedAt) return existing;
  return db.lessonProgress.upsert({
    where: { userId_lessonId: { userId, lessonId } },
    create: { userId, lessonId, completedAt: new Date() },
    update: { completedAt: new Date() },
  });
}
