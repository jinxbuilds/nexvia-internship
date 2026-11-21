import { z } from "zod";

export const issueTypeSchema = z.enum(["STORY", "TASK", "BUG", "EPIC"]);
export const issuePrioritySchema = z.enum(["LOWEST", "LOW", "MEDIUM", "HIGH", "HIGHEST"]);
const storyPoints = z.number().int().min(0).max(100);

export const createIssueSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(20000).optional(),
  type: issueTypeSchema.default("TASK"),
  priority: issuePrioritySchema.default("MEDIUM"),
  storyPoints: storyPoints.optional(),
  /** Defaults to the first status of the project's workflow. */
  statusId: z.uuid().optional(),
  assigneeId: z.uuid().optional(),
  sprintId: z.uuid().optional(),
});

// Status and sprint have dedicated endpoints (move / sprint) so their rules are enforced in one place.
export const updateIssueSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(20000).nullable().optional(),
    type: issueTypeSchema.optional(),
    priority: issuePrioritySchema.optional(),
    storyPoints: storyPoints.nullable().optional(),
    assigneeId: z.uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

/**
 * Move an issue to `statusId`, placed between `prevIssueId` (the card above)
 * and `nextIssueId` (the card below). Omit both to append to the column.
 */
export const moveIssueSchema = z.object({
  statusId: z.uuid(),
  prevIssueId: z.uuid().nullable().optional(),
  nextIssueId: z.uuid().nullable().optional(),
});

/** `sprintId: null` moves the issue to the backlog. */
export const setSprintSchema = z.object({
  sprintId: z.uuid().nullable(),
});

export const listIssuesQuery = z.object({
  statusId: z.uuid().optional(),
  sprintId: z.uuid().optional(),
  backlog: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  assigneeId: z.uuid().optional(),
  type: issueTypeSchema.optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export type CreateIssueInput = z.infer<typeof createIssueSchema>;
export type UpdateIssueInput = z.infer<typeof updateIssueSchema>;
export type MoveIssueInput = z.infer<typeof moveIssueSchema>;
export type ListIssuesQuery = z.infer<typeof listIssuesQuery>;
