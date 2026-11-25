import { z } from "zod";
import type { TenantContext } from "../../types/express.js";

export const listAuditQuery = z.object({
  entityType: z.enum(["workspace", "member", "project", "board", "workflow", "issue", "comment", "attachment", "sprint", "webhook", "billing"]).optional(),
  entityId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Return entries older than this entry id (ids are time-ordered UUIDv7). */
  before: z.uuid().optional(),
});

export type ListAuditQuery = z.infer<typeof listAuditQuery>;

export async function list(ctx: TenantContext, query: ListAuditQuery) {
  const rows = await ctx.db.auditLog.findMany({
    where: {
      entityType: query.entityType,
      entityId: query.entityId,
      ...(query.before ? { id: { lt: query.before } } : {}),
    },
    select: {
      id: true,
      entityType: true,
      entityId: true,
      action: true,
      before: true,
      after: true,
      createdAt: true,
      actor: { select: { id: true, name: true } },
    },
    orderBy: { id: "desc" },
    take: query.limit,
  });
  return { data: rows, nextBefore: rows.length === query.limit ? rows.at(-1)?.id ?? null : null };
}
