import type { Request, Response } from "express";
import { z } from "zod";
import { parseId } from "../../lib/validation.js";
import { userOf } from "../../middleware/auth.js";
import { adminCourseEditSchema } from "../instructor/instructor.schemas.js";
import * as manage from "./admin-courses.service.js";
import * as review from "./review.service.js";

const listQuery = z.object({
  status: z.enum(["DRAFT", "PENDING_REVIEW", "PUBLISHED", "REJECTED"]).default("PENDING_REVIEW"),
});
const rejectSchema = z.object({
  reason: z.string().trim().min(10, "Give the instructor a reason of at least 10 characters").max(2000),
});

const courseId = (req: Request) => parseId(req.params.courseId, "Course");

export async function list(req: Request, res: Response) {
  const { status } = listQuery.parse(req.query);
  res.json({ data: await review.list(status) });
}

export async function get(req: Request, res: Response) {
  res.json(await review.get(courseId(req)));
}

export async function approve(req: Request, res: Response) {
  res.json(await review.approve(courseId(req)));
}

export async function reject(req: Request, res: Response) {
  const { reason } = rejectSchema.parse(req.body);
  res.json(await review.reject(courseId(req), reason));
}

const manageQuery = z.object({ search: z.string().trim().max(120).optional() });
/** GET /api/admin/manage/courses?search= : every course, any status. */
export async function listAll(req: Request, res: Response) {
  res.json({ data: await manage.listAll(manageQuery.parse(req.query).search) });
}

export async function edit(req: Request, res: Response) {
  res.json(await manage.edit(courseId(req), userOf(req).id, adminCourseEditSchema.parse(req.body)));
}

export async function removeOrArchive(req: Request, res: Response) {
  res.json(await manage.removeOrArchive(courseId(req), userOf(req).id));
}
