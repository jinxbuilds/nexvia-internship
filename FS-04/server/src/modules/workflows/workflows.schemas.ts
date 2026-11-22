import { z } from "zod";

export const statusCategorySchema = z.enum(["TODO", "IN_PROGRESS", "DONE"]);
const statusName = z.string().trim().min(1).max(50);

export const createStatusSchema = z.object({
  name: statusName,
  category: statusCategorySchema,
});

export const updateStatusSchema = z
  .object({
    name: statusName.optional(),
    category: statusCategorySchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.category !== undefined, "Nothing to update");

/** The workflow's status ids in their new order; must list every status exactly once. */
export const reorderStatusesSchema = z.object({
  statusIds: z.array(z.uuid()).min(1).max(50),
});

/** Issues still in the deleted status are moved here (required when there are any). */
export const deleteStatusQuery = z.object({
  moveToStatusId: z.uuid().optional(),
});

/** Replaces the whole transition matrix. */
export const setTransitionsSchema = z.object({
  transitions: z
    .array(z.object({ fromStatusId: z.uuid(), toStatusId: z.uuid() }))
    .max(2500),
});

export type CreateStatusInput = z.infer<typeof createStatusSchema>;
export type UpdateStatusInput = z.infer<typeof updateStatusSchema>;
export type SetTransitionsInput = z.infer<typeof setTransitionsSchema>;
