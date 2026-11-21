import { z } from "zod";

export const createProjectSchema = z.object({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/, "Key must be 2-10 letters/digits and start with a letter"),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(5000).optional(),
});

// The key is part of every issue key (PROJ-42), so it cannot be changed.
export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
