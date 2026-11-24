import type { Prisma } from "../../generated/prisma/client.js";
import { badRequest, notFound } from "../../lib/errors.js";
import type { TenantContext } from "../../types/express.js";
import type { ListNotificationsQuery } from "./notifications.schemas.js";

const notificationSelect = {
  id: true,
  type: true,
  issueId: true,
  sprintId: true,
  data: true,
  readAt: true,
  createdAt: true,
} as const satisfies Prisma.NotificationSelect;

// Keyset pagination, newest first: the cursor encodes the last row's (createdAt, id).
function encodeCursor(row: { createdAt: Date; id: string }) {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString("base64url");
}

function decodeCursor(cursor: string) {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(iso ?? "");
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) throw badRequest("Invalid cursor");
  return { createdAt, id };
}

/** The caller's own notifications in this workspace; nobody can read another member's. */
export async function list(ctx: TenantContext, query: ListNotificationsQuery) {
  const where: Prisma.NotificationWhereInput = { userId: ctx.userId };
  if (query.unread) where.readAt = null;
  if (query.cursor) {
    const c = decodeCursor(query.cursor);
    where.OR = [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }];
  }
  const rows = await ctx.db.notification.findMany({
    where,
    select: notificationSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.limit + 1,
  });
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return { data: page, nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null };
}

export async function unreadCount(ctx: TenantContext) {
  return { count: await ctx.db.notification.count({ where: { userId: ctx.userId, readAt: null } }) };
}

export async function markRead(ctx: TenantContext, notificationId: string) {
  const own = await ctx.db.notification.findFirst({
    where: { id: notificationId, userId: ctx.userId },
    select: { id: true, readAt: true },
  });
  if (!own) throw notFound("Notification");
  if (own.readAt) return ctx.db.notification.findUniqueOrThrow({ where: { id: own.id }, select: notificationSelect });
  return ctx.db.notification.update({ where: { id: own.id }, data: { readAt: new Date() }, select: notificationSelect });
}

export async function markAllRead(ctx: TenantContext) {
  const result = await ctx.db.notification.updateMany({
    where: { userId: ctx.userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: result.count };
}
