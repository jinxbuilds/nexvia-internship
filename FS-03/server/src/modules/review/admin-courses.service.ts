import type { Prisma } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { deleteStoredFiles } from "../../storage/index.js";
import { assetFileKeys } from "../../storage/storage.js";
import type { UpdateCourseInput } from "../instructor/instructor.schemas.js";

/** Admin course list: every status, optional title search, with the counts that decide delete vs archive. */
export async function listAll(search: string | undefined) {
  const rows = await prisma.course.findMany({
    where: search ? { title: { contains: search, mode: "insensitive" } } : {},
    orderBy: [{ updatedAt: "desc" }],
    select: {
      id: true,
      slug: true,
      title: true,
      description: true,
      category: true,
      priceCents: true,
      currency: true,
      status: true,
      archivedAt: true,
      updatedAt: true,
      instructor: { select: { id: true, name: true, email: true } },
      _count: { select: { enrollments: true, payments: true } },
    },
  });
  return rows.map(({ _count, ...c }) => ({
    ...c,
    enrollmentCount: _count.enrollments,
    paymentCount: _count.payments,
    deletable: _count.enrollments === 0 && _count.payments === 0,
  }));
}

const editable = (c: { title: string; description: string; category: string; priceCents: number }) => ({
  title: c.title,
  description: c.description,
  category: c.category,
  priceCents: c.priceCents,
});

/**
 * Edits any course, published or not. Payments store their own amounts, so a price change only
 * affects purchases made afterwards.
 */
export async function edit(
  courseId: string,
  actorId: string,
  input: Pick<UpdateCourseInput, "title" | "description" | "category" | "priceCents">,
) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.course.findUnique({ where: { id: courseId } });
    if (!before) throw notFound("Course");
    const data: Prisma.CourseUpdateInput = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = input.description;
    if (input.category !== undefined) data.category = input.category;
    if (input.priceCents !== undefined) data.priceCents = input.priceCents;
    const after = await tx.course.update({ where: { id: courseId }, data });
    await audit(tx, {
      actorId,
      action: "course.edit",
      entity: "Course",
      entityId: courseId,
      before: editable(before),
      after: editable(after),
    });
    return after;
  });
}

/**
 * Deletes a course nobody has enrolled in or paid for. Otherwise archives it: it leaves the catalog
 * and cannot be bought, and students who already have it keep access.
 */
export async function removeOrArchive(courseId: string, actorId: string): Promise<{ result: "deleted" | "archived" }> {
  const course = await prisma.course.findUnique({
    where: { id: courseId },
    include: { _count: { select: { enrollments: true, payments: true } } },
  });
  if (!course) throw notFound("Course");

  if (course._count.enrollments > 0 || course._count.payments > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.course.update({ where: { id: courseId }, data: { archivedAt: course.archivedAt ?? new Date() } });
      await audit(tx, {
        actorId,
        action: "course.archive",
        entity: "Course",
        entityId: courseId,
        before: { title: course.title, status: course.status, archived: course.archivedAt !== null },
        after: { archived: true, enrollments: course._count.enrollments, payments: course._count.payments },
      });
    });
    return { result: "archived" };
  }

  const videos = await prisma.videoAsset.findMany({
    where: { lesson: { section: { courseId } } },
    select: { storageKey: true, hlsKeys: true },
  });
  await prisma.$transaction(async (tx) => {
    await tx.course.delete({ where: { id: courseId } });
    await audit(tx, {
      actorId,
      action: "course.delete",
      entity: "Course",
      entityId: courseId,
      before: { title: course.title, status: course.status },
    });
  });
  await deleteStoredFiles(videos.flatMap(assetFileKeys));
  return { result: "deleted" };
}
