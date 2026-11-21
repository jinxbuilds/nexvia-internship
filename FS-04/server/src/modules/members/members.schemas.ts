import { z } from "zod";

export const roleSchema = z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]);

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  role: roleSchema.default("MEMBER"),
});

export const updateMemberSchema = z.object({
  role: roleSchema,
});

export type AddMemberInput = z.infer<typeof addMemberSchema>;
