import { z } from "zod";

/** Markdown source. Rendering and sanitising happen in the client. */
const body = z.string().trim().min(1, "Comment cannot be empty").max(10_000);

export const createCommentSchema = z.object({ body });
export const updateCommentSchema = z.object({ body });

export const listCommentsQuery = z.object({
  /** Opaque cursor from the previous page's `nextCursor`. */
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type ListCommentsQuery = z.infer<typeof listCommentsQuery>;
