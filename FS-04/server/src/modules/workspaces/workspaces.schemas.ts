import { z } from "zod";

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, digits and single hyphens");

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: slugSchema.optional(),
});

export const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export function slugify(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base.length >= 3 ? base : `${base || "workspace"}-ws`.slice(0, 40);
}
