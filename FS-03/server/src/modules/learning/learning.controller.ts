import type { Request, Response } from "express";
import { z } from "zod";
import { userOf } from "../../middleware/auth.js";
import { parseId } from "../../lib/validation.js";
import { submitAttemptSchema } from "../quizzes/quizzes.schemas.js";
import * as quizzes from "../quizzes/quizzes.service.js";
import * as learning from "./learning.service.js";

const positionSchema = z.object({ positionSeconds: z.number().int().min(0).max(24 * 3600) });
const lessonId = (req: Request) => parseId(req.params.lessonId, "Lesson");

export async function myEnrollments(req: Request, res: Response) {
  res.json({ data: await learning.myEnrollments(userOf(req).id) });
}

export async function coursePlayer(req: Request, res: Response) {
  res.json(await learning.coursePlayer(parseId(req.params.courseId, "Course"), userOf(req)));
}

export async function lesson(req: Request, res: Response) {
  res.json(await learning.lesson(lessonId(req), userOf(req)));
}

export async function saveVideoPosition(req: Request, res: Response) {
  const { positionSeconds } = positionSchema.parse(req.body);
  res.json(await learning.saveVideoPosition(lessonId(req), userOf(req), positionSeconds));
}

export async function completeLesson(req: Request, res: Response) {
  res.json(await learning.completeLesson(lessonId(req), userOf(req)));
}

export async function getQuiz(req: Request, res: Response) {
  res.json(await quizzes.getForStudent(lessonId(req), userOf(req)));
}

export async function submitAttempt(req: Request, res: Response) {
  const input = submitAttemptSchema.parse(req.body);
  res.status(201).json(await quizzes.submitAttempt(lessonId(req), userOf(req), input));
}

export async function listAttempts(req: Request, res: Response) {
  res.json({ data: await quizzes.listAttempts(lessonId(req), userOf(req)) });
}
