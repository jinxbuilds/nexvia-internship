import type { SprintState } from "../../generated/prisma/client.js";
import { diff, writeAudit } from "../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { recordEvent, type RecordedEvent } from "../../lib/events.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import { dispatchEvents } from "../../queue/dispatch.js";
import type { TenantContext } from "../../types/express.js";
import { findProject } from "../projects/projects.service.js";
import type { CreateSprintInput, StartSprintInput, UpdateSprintInput } from "./sprints.schemas.js";

const sprintSelect = {
  id: true,
  projectId: true,
  name: true,
  goal: true,
  state: true,
  startDate: true,
  endDate: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

async function findSprint(db: TenantTx, sprintId: string) {
  const sprint = await db.sprint.findUnique({ where: { id: sprintId }, select: sprintSelect });
  if (!sprint) throw notFound("Sprint");
  return sprint;
}

export async function list(ctx: TenantContext, projectId: string, state?: SprintState) {
  await findProject(ctx.db, projectId);
  return ctx.db.sprint.findMany({
    where: { projectId, state },
    select: { ...sprintSelect, _count: { select: { issues: true } } },
    orderBy: { createdAt: "asc" },
  });
}

/** Sprint with progress numbers computed from its issues. */
export async function get(ctx: TenantContext, sprintId: string) {
  const sprint = await findSprint(ctx.db, sprintId);
  const issues = await ctx.db.issue.findMany({
    where: { sprintId },
    select: { storyPoints: true, status: { select: { category: true } } },
  });
  const done = issues.filter((i) => i.status.category === "DONE");
  const points = (list: typeof issues) => list.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
  return {
    ...sprint,
    progress: {
      issues: issues.length,
      doneIssues: done.length,
      points: points(issues),
      donePoints: points(done),
    },
  };
}

export async function create(ctx: TenantContext, projectId: string, input: CreateSprintInput) {
  return ctx.db.$transaction(async (tx) => {
    await findProject(tx, projectId);
    const sprint = await tx.sprint.create({
      data: { workspaceId: ctx.workspaceId, projectId, ...input },
      select: sprintSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "sprint",
      entityId: sprint.id,
      action: "sprint.created",
      after: { name: sprint.name },
    });
    return sprint;
  });
}

export async function update(ctx: TenantContext, sprintId: string, input: UpdateSprintInput) {
  return ctx.db.$transaction(async (tx) => {
    const before = await findSprint(tx, sprintId);
    if (before.state === "COMPLETED") throw conflict("A completed sprint cannot be edited", "SPRINT_COMPLETED");
    const start = input.startDate === undefined ? before.startDate : input.startDate;
    const end = input.endDate === undefined ? before.endDate : input.endDate;
    if (start && end && end <= start) throw badRequest("endDate must be after startDate");

    const sprint = await tx.sprint.update({ where: { id: sprintId }, data: input, select: sprintSelect });
    const changes = diff(before, input);
    if (changes.changed) {
      await writeAudit(tx, ctx, { entityType: "sprint", entityId: sprintId, action: "sprint.updated", ...changes });
    }
    return sprint;
  });
}

/** Deletes a planned or active sprint; its issues go back to the backlog. */
export async function remove(ctx: TenantContext, sprintId: string) {
  await ctx.db.$transaction(async (tx) => {
    const sprint = await findSprint(tx, sprintId);
    if (sprint.state === "COMPLETED") throw conflict("A completed sprint cannot be deleted", "SPRINT_COMPLETED");
    const moved = await tx.issue.updateMany({ where: { sprintId }, data: { sprintId: null } });
    await tx.sprint.delete({ where: { id: sprintId } });
    await writeAudit(tx, ctx, {
      entityType: "sprint",
      entityId: sprintId,
      action: "sprint.deleted",
      before: { name: sprint.name, state: sprint.state, issuesMovedToBacklog: moved.count },
    });
  });
}

type SprintRow = Awaited<ReturnType<typeof findSprint>>;

/** The sprint fields carried in event payloads. */
function eventSprint(s: SprintRow) {
  return { id: s.id, name: s.name, projectId: s.projectId, goal: s.goal, startDate: s.startDate, endDate: s.endDate };
}

/** Members with an issue assigned in the sprint: the people its start and end concern. */
async function sprintAssignees(tx: TenantTx, sprintId: string): Promise<string[]> {
  const rows = await tx.issue.findMany({
    where: { sprintId, assigneeId: { not: null } },
    select: { assigneeId: true },
    distinct: ["assigneeId"],
  });
  return rows.map((r) => r.assigneeId!);
}

export async function start(ctx: TenantContext, sprintId: string, input: StartSprintInput) {
  const events: RecordedEvent[] = [];
  const result = await ctx.db.$transaction(async (tx) => {
    const sprint = await findSprint(tx, sprintId);
    if (sprint.state !== "PLANNED") throw conflict("Only a planned sprint can be started", "INVALID_SPRINT_STATE");
    // A partial unique index also guarantees this at database level (concurrent starts -> 409).
    const active = await tx.sprint.findFirst({
      where: { projectId: sprint.projectId, state: "ACTIVE" },
      select: { id: true, name: true },
    });
    if (active) throw conflict(`Sprint "${active.name}" is already active in this project`, "SPRINT_ALREADY_ACTIVE");

    const startDate = input.startDate ?? sprint.startDate ?? new Date();
    const endDate = input.endDate ?? sprint.endDate;
    if (endDate && endDate <= startDate) throw badRequest("endDate must be after startDate");

    // The committed scope, which the sprint report compares the outcome against.
    const committed = await tx.issue.findMany({ where: { sprintId }, select: { id: true, storyPoints: true } });
    const updated = await tx.sprint.update({
      where: { id: sprintId },
      data: {
        state: "ACTIVE",
        startedAt: new Date(),
        startDate,
        endDate,
        committedPoints: committed.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0),
        committedIssueCount: committed.length,
        committedIssueIds: committed.map((i) => i.id),
      },
      select: sprintSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "sprint",
      entityId: sprintId,
      action: "sprint.started",
      before: { state: sprint.state },
      after: { state: updated.state, startDate, endDate },
    });
    events.push(
      await recordEvent(tx, ctx, "sprint.started", {
        sprint: eventSprint(updated),
        assigneeIds: await sprintAssignees(tx, sprintId),
      }),
    );
    return updated;
  });
  await dispatchEvents(events);
  return result;
}

/**
 * Completes the active sprint. Issues whose status is not in the DONE category
 * move to `moveOpenIssuesTo` (a planned sprint of the same project) or the backlog.
 */
export async function complete(ctx: TenantContext, sprintId: string, moveOpenIssuesTo: string | null) {
  const events: RecordedEvent[] = [];
  const result = await ctx.db.$transaction(async (tx) => {
    const sprint = await findSprint(tx, sprintId);
    if (sprint.state !== "ACTIVE") throw conflict("Only an active sprint can be completed", "INVALID_SPRINT_STATE");

    if (moveOpenIssuesTo) {
      if (moveOpenIssuesTo === sprintId) throw badRequest("Open issues cannot move into the sprint being completed");
      const target = await tx.sprint.findFirst({
        where: { id: moveOpenIssuesTo, projectId: sprint.projectId },
        select: { state: true },
      });
      if (!target) throw notFound("Sprint");
      if (target.state !== "PLANNED") throw conflict("Open issues can only move to a planned sprint", "INVALID_SPRINT_STATE");
    }

    // Captured before open issues leave the sprint.
    const assigneeIds = await sprintAssignees(tx, sprintId);
    const issues = await tx.issue.findMany({
      where: { sprintId },
      select: { id: true, key: true, title: true, storyPoints: true, status: { select: { category: true } } },
      orderBy: { number: "asc" },
    });
    const moved = await tx.issue.updateMany({
      where: { sprintId, status: { category: { not: "DONE" } } },
      data: { sprintId: moveOpenIssuesTo },
    });
    const completedIssues = await tx.issue.count({ where: { sprintId } });

    const updated = await tx.sprint.update({
      where: { id: sprintId },
      data: { state: "COMPLETED", completedAt: new Date() },
      select: sprintSelect,
    });
    const summary = { completedIssues, movedIssues: moved.count, movedTo: moveOpenIssuesTo };
    await writeAudit(tx, ctx, {
      entityType: "sprint",
      entityId: sprintId,
      action: "sprint.completed",
      before: { state: sprint.state },
      after: { state: updated.state, ...summary },
    });
    events.push(
      await recordEvent(tx, ctx, "sprint.completed", {
        sprint: { ...eventSprint(updated), startedAt: updated.startedAt, completedAt: updated.completedAt },
        summary,
        assigneeIds,
        // The sprint's issues as they stood at completion, for the sprint report.
        issues: issues.map((i) => ({
          id: i.id,
          key: i.key,
          title: i.title,
          storyPoints: i.storyPoints,
          done: i.status.category === "DONE",
        })),
      }),
    );
    return { ...updated, summary };
  });
  await dispatchEvents(events);
  return result;
}
