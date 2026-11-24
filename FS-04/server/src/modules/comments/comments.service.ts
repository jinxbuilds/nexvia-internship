import { can } from "../../auth/permissions.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { writeAudit } from "../../lib/audit.js";
import { badRequest, forbidden, notFound } from "../../lib/errors.js";
import { recordEvent, type RecordedEvent } from "../../lib/events.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import { dispatchEvents } from "../../queue/dispatch.js";
import type { TenantContext } from "../../types/express.js";
import type { ListCommentsQuery } from "./comments.schemas.js";
import { mentionedMemberIds } from "./mentions.js";

const commentSelect = {
  id: true,
  issueId: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  editedAt: true,
  author: { select: { id: true, name: true } },
} as const satisfies Prisma.CommentSelect;

async function assertIssueExists(db: TenantTx, issueId: string) {
  const issue = await db.issue.findUnique({
    where: { id: issueId },
    select: { id: true, key: true, title: true, projectId: true, reporterId: true, assigneeId: true },
  });
  if (!issue) throw notFound("Issue");
  return issue;
}

async function findComment(db: TenantTx, commentId: string) {
  const comment = await db.comment.findUnique({
    where: { id: commentId },
    select: { id: true, issueId: true, authorId: true, body: true },
  });
  if (!comment) throw notFound("Comment");
  return comment;
}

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

export async function list(ctx: TenantContext, issueId: string, query: ListCommentsQuery) {
  await assertIssueExists(ctx.db, issueId);
  const where: Prisma.CommentWhereInput = { issueId };
  if (query.cursor) {
    const c = decodeCursor(query.cursor);
    where.OR = [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }];
  }
  const rows = await ctx.db.comment.findMany({
    where,
    select: commentSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: query.limit + 1,
  });
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return { data: page, nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null };
}

export async function create(ctx: TenantContext, issueId: string, body: string) {
  const events: RecordedEvent[] = [];
  const result = await ctx.db.$transaction(async (tx) => {
    const issue = await assertIssueExists(tx, issueId);
    const comment = await tx.comment.create({
      data: { workspaceId: ctx.workspaceId, issueId, authorId: ctx.userId, body },
      select: commentSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "comment",
      entityId: comment.id,
      action: "comment.created",
      after: { issueId, body },
    });
    events.push(
      await recordEvent(tx, ctx, "comment.created", {
        comment: { id: comment.id, body: comment.body, author: comment.author },
        issue,
        mentionedUserIds: await mentionedMemberIds(tx, body),
      }),
    );
    return comment;
  });
  await dispatchEvents(events);
  return result;
}

/** Only the author may edit a comment, whatever their role. */
export async function update(ctx: TenantContext, commentId: string, body: string) {
  return ctx.db.$transaction(async (tx) => {
    const before = await findComment(tx, commentId);
    if (before.authorId !== ctx.userId) throw forbidden("You can only edit your own comments");
    if (before.body === body) {
      return tx.comment.findUniqueOrThrow({ where: { id: commentId }, select: commentSelect });
    }
    const comment = await tx.comment.update({
      where: { id: commentId },
      data: { body, editedAt: new Date() },
      select: commentSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "comment",
      entityId: commentId,
      action: "comment.updated",
      before: { issueId: before.issueId, body: before.body },
      after: { issueId: before.issueId, body },
    });
    return comment;
  });
}

/** Authors may delete their own comments; OWNER/ADMIN may delete any. */
export async function remove(ctx: TenantContext, commentId: string) {
  await ctx.db.$transaction(async (tx) => {
    const comment = await findComment(tx, commentId);
    if (comment.authorId !== ctx.userId && !can(ctx.role, "comment:moderate")) {
      throw forbidden("You can only delete your own comments");
    }
    await tx.comment.delete({ where: { id: commentId } });
    await writeAudit(tx, ctx, {
      entityType: "comment",
      entityId: commentId,
      action: "comment.deleted",
      before: { issueId: comment.issueId, authorId: comment.authorId, body: comment.body },
    });
  });
}
