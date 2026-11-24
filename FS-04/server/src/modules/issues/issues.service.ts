import type { Prisma } from "../../generated/prisma/client.js";
import { diff, writeAudit } from "../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { recordEvent, type RecordedEvent } from "../../lib/events.js";
import { rankBetween } from "../../lib/rank.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import { dispatchEvents } from "../../queue/dispatch.js";
import { deleteStoredFiles } from "../../storage/index.js";
import type { TenantContext } from "../../types/express.js";
import { storageKeys } from "../attachments/attachments.service.js";
import { findProject } from "../projects/projects.service.js";
import { assertTransitionAllowed, findProjectStatus, firstStatus } from "../workflows/workflows.service.js";
import type { CreateIssueInput, ListIssuesQuery, MoveIssueInput, UpdateIssueInput } from "./issues.schemas.js";

/** Fields shown on a board card / list row. */
export const issueCardSelect = {
  id: true,
  key: true,
  title: true,
  type: true,
  priority: true,
  storyPoints: true,
  statusId: true,
  rank: true,
  sprintId: true,
  assigneeId: true,
  assignee: { select: { user: { select: { id: true, name: true } } } },
  updatedAt: true,
} as const satisfies Prisma.IssueSelect;

const issueDetailSelect = {
  ...issueCardSelect,
  projectId: true,
  number: true,
  description: true,
  reporter: { select: { id: true, name: true } },
  status: { select: { id: true, name: true, category: true } },
  sprint: { select: { id: true, name: true, state: true } },
  createdAt: true,
} as const satisfies Prisma.IssueSelect;

type IssueRow = Prisma.IssueGetPayload<{ select: typeof issueCardSelect }>;

/** Flattens the assignee relation into `{ id, name } | null`. */
export function presentIssue<T extends IssueRow>(issue: T) {
  const { assignee, ...rest } = issue;
  return { ...rest, assignee: assignee ? assignee.user : null };
}

async function findIssue(db: TenantTx, issueId: string) {
  const issue = await db.issue.findUnique({
    where: { id: issueId },
    select: {
      id: true,
      key: true,
      title: true,
      description: true,
      type: true,
      priority: true,
      storyPoints: true,
      assigneeId: true,
      projectId: true,
      statusId: true,
      rank: true,
      sprintId: true,
      sprint: { select: { state: true } },
    },
  });
  if (!issue) throw notFound("Issue");
  return issue;
}

async function assertAssignable(db: TenantTx, userId: string) {
  const member = await db.membership.findFirst({ where: { userId }, select: { id: true } });
  if (!member) throw notFound("Assignee");
}

/** A sprint of the same project that can still receive issues. */
export async function findOpenSprint(db: TenantTx, projectId: string, sprintId: string) {
  const sprint = await db.sprint.findFirst({ where: { id: sprintId, projectId }, select: { id: true, state: true } });
  if (!sprint) throw notFound("Sprint");
  if (sprint.state === "COMPLETED") throw conflict("Issues cannot be added to a completed sprint", "SPRINT_COMPLETED");
  return sprint;
}

async function lastRankInStatus(db: TenantTx, statusId: string, excludeIssueId?: string) {
  const last = await db.issue.findFirst({
    where: { statusId, ...(excludeIssueId ? { id: { not: excludeIssueId } } : {}) },
    orderBy: [{ rank: "desc" }, { id: "desc" }],
    select: { rank: true },
  });
  return last?.rank ?? null;
}

export async function list(ctx: TenantContext, projectId: string, query: ListIssuesQuery) {
  await findProject(ctx.db, projectId);
  const where: Prisma.IssueWhereInput = {
    projectId,
    statusId: query.statusId,
    assigneeId: query.assigneeId,
    type: query.type,
  };
  if (query.backlog) where.sprintId = null;
  else if (query.sprintId) where.sprintId = query.sprintId;
  if (query.q) {
    where.OR = [{ title: { contains: query.q, mode: "insensitive" } }, { key: query.q.toUpperCase() }];
  }

  const [rows, total] = await Promise.all([
    ctx.db.issue.findMany({
      where,
      select: issueCardSelect,
      orderBy: [{ rank: "asc" }, { id: "asc" }],
      take: query.limit,
      skip: query.offset,
    }),
    ctx.db.issue.count({ where }),
  ]);
  return { data: rows.map(presentIssue), total };
}

export async function get(ctx: TenantContext, issueId: string) {
  const issue = await ctx.db.issue.findUnique({ where: { id: issueId }, select: issueDetailSelect });
  if (!issue) throw notFound("Issue");
  return presentIssue(issue);
}

/** The issue fields carried in event payloads (webhooks, notifications). */
function eventIssue(issue: { id: string; key: string; title: string; projectId: string }) {
  return { id: issue.id, key: issue.key, title: issue.title, projectId: issue.projectId };
}

export async function create(ctx: TenantContext, projectId: string, input: CreateIssueInput) {
  const events: RecordedEvent[] = [];
  const result = await ctx.db.$transaction(async (tx) => {
    await findProject(tx, projectId);
    const status = input.statusId
      ? await findProjectStatus(tx, projectId, input.statusId)
      : await firstStatus(tx, projectId);
    if (input.assigneeId) await assertAssignable(tx, input.assigneeId);
    if (input.sprintId) await findOpenSprint(tx, projectId, input.sprintId);

    // Row-level lock on the project serialises concurrent creates, so numbers never repeat.
    const project = await tx.project.update({
      where: { id: projectId },
      data: { issueCounter: { increment: 1 } },
      select: { key: true, issueCounter: true },
    });
    const rank = rankBetween(await lastRankInStatus(tx, status.id), null);

    const issue = await tx.issue.create({
      data: {
        workspaceId: ctx.workspaceId,
        projectId,
        number: project.issueCounter,
        key: `${project.key}-${project.issueCounter}`,
        title: input.title,
        description: input.description,
        type: input.type,
        priority: input.priority,
        storyPoints: input.storyPoints,
        statusId: status.id,
        rank,
        sprintId: input.sprintId,
        assigneeId: input.assigneeId,
        reporterId: ctx.userId,
      },
      select: issueDetailSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "issue",
      entityId: issue.id,
      action: "issue.created",
      after: { key: issue.key, title: issue.title, statusId: issue.statusId, sprintId: issue.sprintId },
    });
    events.push(
      await recordEvent(tx, ctx, "issue.created", {
        issue: {
          ...eventIssue(issue),
          type: issue.type,
          priority: issue.priority,
          storyPoints: issue.storyPoints,
          status: issue.status,
          sprintId: issue.sprintId,
          assigneeId: issue.assigneeId,
          reporterId: issue.reporter.id,
        },
      }),
    );
    if (issue.assigneeId) {
      events.push(await recordEvent(tx, ctx, "issue.assigned", { issue: eventIssue(issue), assigneeId: issue.assigneeId }));
    }
    return presentIssue(issue);
  });
  await dispatchEvents(events);
  return result;
}

export async function update(ctx: TenantContext, issueId: string, input: UpdateIssueInput) {
  const events: RecordedEvent[] = [];
  const result = await ctx.db.$transaction(async (tx) => {
    const before = await findIssue(tx, issueId);
    if (input.assigneeId) await assertAssignable(tx, input.assigneeId);

    const issue = await tx.issue.update({ where: { id: issueId }, data: input, select: issueDetailSelect });
    const changes = diff(before, input);
    if (changes.changed) {
      await writeAudit(tx, ctx, { entityType: "issue", entityId: issueId, action: "issue.updated", ...changes });
      events.push(
        await recordEvent(tx, ctx, "issue.updated", {
          issue: eventIssue(issue),
          changes: { before: changes.before, after: changes.after },
        }),
      );
      if (issue.assigneeId && issue.assigneeId !== before.assigneeId) {
        events.push(await recordEvent(tx, ctx, "issue.assigned", { issue: eventIssue(issue), assigneeId: issue.assigneeId }));
      }
    }
    return presentIssue(issue);
  });
  await dispatchEvents(events);
  return result;
}

/** Deletes the issue (comments and attachment rows cascade), then its attachment objects. */
export async function remove(ctx: TenantContext, issueId: string) {
  const keys = await ctx.db.$transaction(async (tx) => {
    const issue = await findIssue(tx, issueId);
    const attachmentKeys = await storageKeys(tx, { issueId });
    await tx.issue.delete({ where: { id: issueId } });
    await writeAudit(tx, ctx, {
      entityType: "issue",
      entityId: issueId,
      action: "issue.deleted",
      before: { key: issue.key, title: issue.title },
    });
    return attachmentKeys;
  });
  await deleteStoredFiles(keys);
}

/** A neighbour card used for positioning; must be another issue in the target column. */
async function findNeighbour(db: TenantTx, neighbourId: string, issueId: string, statusId: string) {
  if (neighbourId === issueId) throw badRequest("An issue cannot be positioned relative to itself");
  const neighbour = await db.issue.findUnique({ where: { id: neighbourId }, select: { rank: true, statusId: true } });
  if (!neighbour) throw notFound("Issue");
  if (neighbour.statusId !== statusId) throw badRequest("The neighbouring issue is not in the target column");
  return neighbour;
}

/**
 * Moves an issue to a status (column) and position. A status change must be an
 * allowed workflow transition (409 otherwise). The change and its audit entry are
 * written in one transaction.
 */
export async function move(ctx: TenantContext, issueId: string, input: MoveIssueInput) {
  const events: RecordedEvent[] = [];
  const result = await ctx.db.$transaction(async (tx) => {
    const issue = await findIssue(tx, issueId);
    const target = await findProjectStatus(tx, issue.projectId, input.statusId);
    const current = await findProjectStatus(tx, issue.projectId, issue.statusId);
    await assertTransitionAllowed(tx, target.workflowId, current, target);

    let prev = input.prevIssueId ? (await findNeighbour(tx, input.prevIssueId, issueId, target.id)).rank : null;
    let next = input.nextIssueId ? (await findNeighbour(tx, input.nextIssueId, issueId, target.id)).rank : null;

    if (prev === null && next === null) {
      prev = await lastRankInStatus(tx, target.id, issueId);
    } else if (next === null && prev !== null) {
      const after = await tx.issue.findFirst({
        where: { statusId: target.id, rank: { gt: prev }, id: { not: issueId } },
        orderBy: [{ rank: "asc" }, { id: "asc" }],
        select: { rank: true },
      });
      next = after?.rank ?? null;
    } else if (prev === null && next !== null) {
      const before = await tx.issue.findFirst({
        where: { statusId: target.id, rank: { lt: next }, id: { not: issueId } },
        orderBy: [{ rank: "desc" }, { id: "desc" }],
        select: { rank: true },
      });
      prev = before?.rank ?? null;
    }
    const rank = rankBetween(prev, next);

    const updated = await tx.issue.update({
      where: { id: issueId },
      data: { statusId: target.id, rank },
      select: issueDetailSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "issue",
      entityId: issueId,
      action: current.id === target.id ? "issue.reordered" : "issue.transitioned",
      before: { statusId: current.id, status: current.name, rank: issue.rank },
      after: { statusId: target.id, status: target.name, rank },
    });
    if (current.id !== target.id) {
      events.push(
        await recordEvent(tx, ctx, "issue.moved", {
          issue: eventIssue(updated),
          from: { id: current.id, name: current.name, category: current.category },
          to: { id: target.id, name: target.name, category: target.category },
        }),
      );
    }
    return presentIssue(updated);
  });
  await dispatchEvents(events);
  return result;
}

/** Puts the issue into a sprint of the same project, or back into the backlog (null). */
export async function setSprint(ctx: TenantContext, issueId: string, sprintId: string | null) {
  return ctx.db.$transaction(async (tx) => {
    const issue = await findIssue(tx, issueId);
    if (issue.sprint?.state === "COMPLETED") {
      throw conflict("Issues of a completed sprint cannot be moved", "SPRINT_COMPLETED");
    }
    if (sprintId) await findOpenSprint(tx, issue.projectId, sprintId);

    const updated = await tx.issue.update({ where: { id: issueId }, data: { sprintId }, select: issueDetailSelect });
    if (issue.sprintId !== sprintId) {
      await writeAudit(tx, ctx, {
        entityType: "issue",
        entityId: issueId,
        action: "issue.sprint_changed",
        before: { sprintId: issue.sprintId },
        after: { sprintId },
      });
    }
    return presentIssue(updated);
  });
}
