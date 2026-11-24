import { assertEditable, findOwnedCourse, findOwnedLesson, findOwnedSection } from "../../lib/course-access.js";
import { assertSameSet, rewritePositions } from "../../lib/ordering.js";
import { prisma } from "../../lib/prisma.js";
import { deleteStoredFiles } from "../../storage/index.js";
import { assetFileKeys } from "../../storage/storage.js";
import type { CreateLessonInput, UpdateLessonInput } from "./instructor.schemas.js";

// --- Sections --------------------------------------------------------------

export async function createSection(courseId: string, instructorId: string, title: string) {
  const course = await findOwnedCourse(courseId, instructorId);
  assertEditable(course);
  return prisma.$transaction(async (tx) => {
    const last = await tx.section.aggregate({ where: { courseId }, _max: { position: true } });
    return tx.section.create({ data: { courseId, title, position: (last._max.position ?? -1) + 1 } });
  });
}

export async function renameSection(sectionId: string, instructorId: string, title: string) {
  const section = await findOwnedSection(sectionId, instructorId);
  assertEditable(section.course);
  return prisma.section.update({ where: { id: section.id }, data: { title } });
}

export async function deleteSection(sectionId: string, instructorId: string) {
  const section = await findOwnedSection(sectionId, instructorId);
  assertEditable(section.course);
  const videos = await prisma.videoAsset.findMany({
    where: { lesson: { sectionId } },
    select: { storageKey: true, hlsKeys: true },
  });
  await prisma.$transaction(async (tx) => {
    await tx.section.delete({ where: { id: sectionId } });
    const rest = await tx.section.findMany({ where: { courseId: section.courseId }, orderBy: { position: "asc" } });
    await rewritePositions(
      rest.map((s) => s.id),
      (id, position) => tx.section.update({ where: { id }, data: { position } }),
    );
  });
  await deleteStoredFiles(videos.flatMap(assetFileKeys));
}

export async function reorderSections(courseId: string, instructorId: string, sectionIds: string[]) {
  const course = await findOwnedCourse(courseId, instructorId);
  assertEditable(course);
  return prisma.$transaction(async (tx) => {
    const current = await tx.section.findMany({ where: { courseId }, select: { id: true } });
    assertSameSet(current.map((s) => s.id), sectionIds, "section");
    await rewritePositions(sectionIds, (id, position) => tx.section.update({ where: { id }, data: { position } }));
    return tx.section.findMany({ where: { courseId }, orderBy: { position: "asc" } });
  });
}

// --- Lessons ---------------------------------------------------------------

export async function createLesson(sectionId: string, instructorId: string, input: CreateLessonInput) {
  const section = await findOwnedSection(sectionId, instructorId);
  assertEditable(section.course);
  return prisma.$transaction(async (tx) => {
    const last = await tx.lesson.aggregate({ where: { sectionId }, _max: { position: true } });
    const lesson = await tx.lesson.create({
      data: { ...input, sectionId, position: (last._max.position ?? -1) + 1 },
    });
    // A quiz lesson always has its (initially empty) quiz.
    if (lesson.type === "QUIZ") await tx.quiz.create({ data: { lessonId: lesson.id } });
    return lesson;
  });
}

export async function updateLesson(lessonId: string, instructorId: string, input: UpdateLessonInput) {
  const lesson = await findOwnedLesson(lessonId, instructorId);
  assertEditable(lesson.section.course);
  return prisma.lesson.update({ where: { id: lesson.id }, data: input });
}

export async function deleteLesson(lessonId: string, instructorId: string) {
  const lesson = await findOwnedLesson(lessonId, instructorId);
  assertEditable(lesson.section.course);
  const video = await prisma.videoAsset.findUnique({ where: { lessonId }, select: { storageKey: true, hlsKeys: true } });
  await prisma.$transaction(async (tx) => {
    await tx.lesson.delete({ where: { id: lessonId } });
    const rest = await tx.lesson.findMany({ where: { sectionId: lesson.sectionId }, orderBy: { position: "asc" } });
    await rewritePositions(
      rest.map((l) => l.id),
      (id, position) => tx.lesson.update({ where: { id }, data: { position } }),
    );
  });
  if (video) await deleteStoredFiles(assetFileKeys(video));
}

export async function reorderLessons(sectionId: string, instructorId: string, lessonIds: string[]) {
  const section = await findOwnedSection(sectionId, instructorId);
  assertEditable(section.course);
  return prisma.$transaction(async (tx) => {
    const current = await tx.lesson.findMany({ where: { sectionId }, select: { id: true } });
    assertSameSet(current.map((l) => l.id), lessonIds, "lesson");
    await rewritePositions(lessonIds, (id, position) => tx.lesson.update({ where: { id }, data: { position } }));
    return tx.lesson.findMany({ where: { sectionId }, orderBy: { position: "asc" } });
  });
}
