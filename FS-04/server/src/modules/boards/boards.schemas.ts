import { z } from "zod";

export const boardKindSchema = z.enum(["KANBAN", "SCRUM"]);

export const createBoardSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: boardKindSchema.default("KANBAN"),
});

export const updateBoardSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    kind: boardKindSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export type CreateBoardInput = z.infer<typeof createBoardSchema>;
export type UpdateBoardInput = z.infer<typeof updateBoardSchema>;
