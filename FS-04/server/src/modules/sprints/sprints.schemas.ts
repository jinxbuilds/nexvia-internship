import { z } from "zod";

const dates = {
  startDate: z.coerce.date().nullable().optional(),
  endDate: z.coerce.date().nullable().optional(),
};

const endAfterStart = (v: { startDate?: Date | null; endDate?: Date | null }) =>
  !v.startDate || !v.endDate || v.endDate > v.startDate;

export const createSprintSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    goal: z.string().trim().max(1000).optional(),
    ...dates,
  })
  .refine(endAfterStart, { message: "endDate must be after startDate", path: ["endDate"] });

export const updateSprintSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    goal: z.string().trim().max(1000).nullable().optional(),
    ...dates,
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine(endAfterStart, { message: "endDate must be after startDate", path: ["endDate"] });

export const startSprintSchema = z
  .object({
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
  })
  .refine(endAfterStart, { message: "endDate must be after startDate", path: ["endDate"] });

/** Where unfinished issues go when the sprint completes: another sprint, or the backlog (null / omitted). */
export const completeSprintSchema = z.object({
  moveOpenIssuesTo: z.uuid().nullable().optional(),
});

export const listSprintsQuery = z.object({
  state: z.enum(["PLANNED", "ACTIVE", "COMPLETED"]).optional(),
});

export type CreateSprintInput = z.infer<typeof createSprintSchema>;
export type UpdateSprintInput = z.infer<typeof updateSprintSchema>;
export type StartSprintInput = z.infer<typeof startSprintSchema>;
