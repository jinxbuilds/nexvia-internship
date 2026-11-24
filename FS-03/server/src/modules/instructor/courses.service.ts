import { randomBytes } from "node:crypto";
import { assertEditable, findOwnedCourse } from "../../lib/course-access.js";
import { conflict, unprocessable } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { deleteStoredFiles } from "../../storage/index.js";
import { assetFileKeys } from "../../storage/storage.js";
import { PLAYABLE_STATUSES } from "../videos/videos.service.js";
import type { CreateCourseInput, UpdateCourseInput } from "./instructor.schemas.js";

function slugify(title: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base || "course"}-${randomBytes(3).toString("hex")}`;
}

/** The full course tree an instructor (or a reviewing admin) works with. */
export const courseTreeInclude = {
  instructor: { select: { id: true, name: true } },
  _count: { select: { enrollments: true } },
  sections: {
    orderBy: { position: "asc" },
    include: {
      lessons: {
        orderBy: { position: "asc" },
        include: {
          video: {
            select: {
              id: true,
              status: true,
              mimeType: true,
              sizeBytes: true,
              originalName: true,
              uploadedAt: true,
              durationSeconds: true,
              failureReason: true,
              readyAt: true,
            },
          },
          quiz: { select: { id: true, passingScore: true, _count: { select: { questions: true } } } },
        },
      },
    },
  },
} as const;

export function listOwn(instructorId: string) {
  return prisma.course.findMany({
    where: { instructorId },
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { sections: true, enrollments: true } } },
  });
}

export function create(instructorId: string, input: CreateCourseInput) {
  return prisma.course.create({ data: { ...input, instructorId, slug: slugify(input.title) } });
}

export async function getTree(courseId: string, instructorId: string) {
  await findOwnedCourse(courseId, instructorId);
  return prisma.course.findUniqueOrThrow({ where: { id: courseId }, include: courseTreeInclude });
}

export async function update(courseId: string, instructorId: string, input: UpdateCourseInput) {
  const course = await findOwnedCourse(courseId, instructorId);
  assertEditable(course);
  return prisma.course.update({ where: { id: course.id }, data: input });
}

export async function remove(courseId: string, instructorId: string) {
  const course = await findOwnedCourse(courseId, instructorId);
  if (course.status !== "DRAFT" && course.status !== "REJECTED") {
    throw conflict("Only draft or rejected courses can be deleted", "COURSE_NOT_DELETABLE");
  }
  const videos = await prisma.videoAsset.findMany({
    where: { lesson: { section: { courseId: course.id } } },
    select: { storageKey: true, hlsKeys: true },
  });
  // Enrollment -> Course is ON DELETE RESTRICT, so a course with students cannot be removed.
  await prisma.course.delete({ where: { id: course.id } });
  await deleteStoredFiles(videos.flatMap(assetFileKeys));
}

export interface ReadinessIssue {
  sectionId?: string;
  lessonId?: string;
  message: string;
}

/** What still blocks a course from being reviewed. Empty = ready. */
export async function readinessIssues(courseId: string): Promise<ReadinessIssue[]> {
  const course = await prisma.course.findUniqueOrThrow({ where: { id: courseId }, include: courseTreeInclude });
  const issues: ReadinessIssue[] = [];
  if (course.sections.length === 0) issues.push({ message: "Add at least one section" });

  for (const section of course.sections) {
    if (section.lessons.length === 0) {
      issues.push({ sectionId: section.id, message: `Section "${section.title}" has no lessons` });
    }
    for (const lesson of section.lessons) {
      const at = { sectionId: section.id, lessonId: lesson.id };
      // The original upload plays while it is transcoded (or if transcoding failed), so any stored video counts.
      if (lesson.type === "VIDEO" && !(lesson.video && (PLAYABLE_STATUSES as readonly string[]).includes(lesson.video.status))) {
        issues.push({ ...at, message: `Video lesson "${lesson.title}" has no uploaded video` });
      }
      if (lesson.type === "QUIZ" && !(lesson.quiz && lesson.quiz._count.questions > 0)) {
        issues.push({ ...at, message: `Quiz lesson "${lesson.title}" has no questions` });
      }
      if (lesson.type === "TEXT" && !lesson.textContent?.trim()) {
        issues.push({ ...at, message: `Text lesson "${lesson.title}" has no content` });
      }
    }
  }
  return issues;
}

export async function submitForReview(courseId: string, instructorId: string) {
  const course = await findOwnedCourse(courseId, instructorId);
  if (course.status !== "DRAFT" && course.status !== "REJECTED") {
    throw conflict(`A ${course.status.toLowerCase().replace("_", " ")} course cannot be submitted`, "INVALID_STATUS");
  }
  const issues = await readinessIssues(course.id);
  if (issues.length > 0) throw unprocessable("The course is not ready for review", issues, "COURSE_INCOMPLETE");

  return prisma.course.update({
    where: { id: course.id },
    data: { status: "PENDING_REVIEW", submittedAt: new Date(), rejectionReason: null },
  });
}
