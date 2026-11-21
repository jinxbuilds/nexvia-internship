import type { Request, Response } from "express";
import { userOf } from "../../middleware/auth.js";
import { parseId } from "../../lib/validation.js";
import * as quizzes from "../quizzes/quizzes.service.js";
import { saveQuizSchema } from "../quizzes/quizzes.schemas.js";
import * as courses from "./courses.service.js";
import * as curriculum from "./curriculum.service.js";
import {
  createCourseSchema,
  createLessonSchema,
  lessonOrderSchema,
  sectionOrderSchema,
  sectionSchema,
  updateCourseSchema,
  updateLessonSchema,
} from "./instructor.schemas.js";

const courseId = (req: Request) => parseId(req.params.courseId, "Course");
const sectionId = (req: Request) => parseId(req.params.sectionId, "Section");
const lessonId = (req: Request) => parseId(req.params.lessonId, "Lesson");

// Courses
export async function listCourses(req: Request, res: Response) {
  res.json({ data: await courses.listOwn(userOf(req).id) });
}

export async function createCourse(req: Request, res: Response) {
  res.status(201).json(await courses.create(userOf(req).id, createCourseSchema.parse(req.body)));
}

export async function getCourse(req: Request, res: Response) {
  res.json(await courses.getTree(courseId(req), userOf(req).id));
}

export async function updateCourse(req: Request, res: Response) {
  res.json(await courses.update(courseId(req), userOf(req).id, updateCourseSchema.parse(req.body)));
}

export async function deleteCourse(req: Request, res: Response) {
  await courses.remove(courseId(req), userOf(req).id);
  res.status(204).end();
}

export async function submitCourse(req: Request, res: Response) {
  res.json(await courses.submitForReview(courseId(req), userOf(req).id));
}

// Sections
export async function createSection(req: Request, res: Response) {
  const { title } = sectionSchema.parse(req.body);
  res.status(201).json(await curriculum.createSection(courseId(req), userOf(req).id, title));
}

export async function renameSection(req: Request, res: Response) {
  const { title } = sectionSchema.parse(req.body);
  res.json(await curriculum.renameSection(sectionId(req), userOf(req).id, title));
}

export async function deleteSection(req: Request, res: Response) {
  await curriculum.deleteSection(sectionId(req), userOf(req).id);
  res.status(204).end();
}

export async function reorderSections(req: Request, res: Response) {
  const { sectionIds } = sectionOrderSchema.parse(req.body);
  res.json({ data: await curriculum.reorderSections(courseId(req), userOf(req).id, sectionIds) });
}

// Lessons
export async function createLesson(req: Request, res: Response) {
  res.status(201).json(await curriculum.createLesson(sectionId(req), userOf(req).id, createLessonSchema.parse(req.body)));
}

export async function updateLesson(req: Request, res: Response) {
  res.json(await curriculum.updateLesson(lessonId(req), userOf(req).id, updateLessonSchema.parse(req.body)));
}

export async function deleteLesson(req: Request, res: Response) {
  await curriculum.deleteLesson(lessonId(req), userOf(req).id);
  res.status(204).end();
}

export async function reorderLessons(req: Request, res: Response) {
  const { lessonIds } = lessonOrderSchema.parse(req.body);
  res.json({ data: await curriculum.reorderLessons(sectionId(req), userOf(req).id, lessonIds) });
}

// Quiz builder
export async function getQuiz(req: Request, res: Response) {
  res.json(await quizzes.getForInstructor(lessonId(req), userOf(req).id));
}

export async function saveQuiz(req: Request, res: Response) {
  res.json(await quizzes.save(lessonId(req), userOf(req).id, saveQuizSchema.parse(req.body)));
}
