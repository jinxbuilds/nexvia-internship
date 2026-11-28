import { z } from "zod";
import { uuid } from "../../lib/validation.js";

const title = z.string().trim().min(3).max(120);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Course fields without defaults, so a partial update never resets a field the caller left out. */
const courseFields = {
  title,
  subtitle: optionalText(160),
  description: z.string().trim().min(1).max(5000),
  category: z.string().trim().min(1).max(50),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]),
  /** Paise; 0 = free, otherwise at least 1.00 (Razorpay's minimum order). Capped at 10,000.00. */
  priceCents: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .refine((v) => v === 0 || v >= 100, "A paid course costs at least 1.00"),
};

export const createCourseSchema = z.object({
  ...courseFields,
  level: courseFields.level.default("BEGINNER"),
  priceCents: courseFields.priceCents.default(0),
});

export const updateCourseSchema = z
  .object(courseFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");

/** What an admin may change on any course. Status, owner and level stay with the review flow. */
export const adminCourseEditSchema = z
  .object({
    title: courseFields.title,
    description: courseFields.description,
    category: courseFields.category,
    priceCents: courseFields.priceCents,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");

export const sectionSchema = z.object({ title: z.string().trim().min(1).max(120) });

export const createLessonSchema = z.object({
  title: z.string().trim().min(1).max(120),
  type: z.enum(["VIDEO", "QUIZ", "TEXT"]),
  textContent: z.string().max(50_000).nullable().optional(),
  durationSeconds: z.number().int().min(0).max(24 * 3600).nullable().optional(),
});

/** The lesson type is fixed at creation so a lesson never orphans its video or quiz. */
export const updateLessonSchema = createLessonSchema
  .omit({ type: true })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Provide at least one field to update");

export const sectionOrderSchema = z.object({ sectionIds: z.array(uuid).max(500) });
export const lessonOrderSchema = z.object({ lessonIds: z.array(uuid).max(500) });

export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;
export type CreateLessonInput = z.infer<typeof createLessonSchema>;
export type UpdateLessonInput = z.infer<typeof updateLessonSchema>;
