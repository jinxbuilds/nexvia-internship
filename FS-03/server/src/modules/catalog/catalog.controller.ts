import type { Request, Response } from "express";
import { z } from "zod";
import { userOf } from "../../middleware/auth.js";
import { parseId } from "../../lib/validation.js";
import { catalogQuerySchema } from "./catalog.schemas.js";
import * as catalog from "./catalog.service.js";

export async function search(req: Request, res: Response) {
  res.json(await catalog.search(catalogQuerySchema.parse(req.query)));
}

export async function categories(_req: Request, res: Response) {
  res.json({ data: await catalog.categories() });
}

export async function detail(req: Request, res: Response) {
  const slug = z.string().max(100).parse(req.params.slug);
  res.json(await catalog.detail(slug, req.user));
}

export async function enroll(req: Request, res: Response) {
  const { enrollment, created } = await catalog.enroll(parseId(req.params.courseId, "Course"), userOf(req).id);
  res.status(created ? 201 : 200).json(enrollment);
}
