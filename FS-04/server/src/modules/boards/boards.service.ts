import type { Prisma } from "../../generated/prisma/client.js";
import { diff, writeAudit } from "../../lib/audit.js";
import { notFound } from "../../lib/errors.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import type { TenantContext } from "../../types/express.js";
import { issueCardSelect, presentIssue } from "../issues/issues.service.js";
import { findProject } from "../projects/projects.service.js";
import { getForProject } from "../workflows/workflows.service.js";
import type { CreateBoardInput, UpdateBoardInput } from "./boards.schemas.js";

const boardSelect = {
  id: true,
  projectId: true,
  name: true,
  kind: true,
  createdAt: true,
  updatedAt: true,
} as const;

async function findBoard(db: TenantTx, boardId: string) {
  const board = await db.board.findUnique({ where: { id: boardId }, select: boardSelect });
  if (!board) throw notFound("Board");
  return board;
}

export async function list(ctx: TenantContext, projectId: string) {
  await findProject(ctx.db, projectId);
  return ctx.db.board.findMany({ where: { projectId }, select: boardSelect, orderBy: { createdAt: "asc" } });
}

export async function create(ctx: TenantContext, projectId: string, input: CreateBoardInput) {
  return ctx.db.$transaction(async (tx) => {
    await findProject(tx, projectId);
    const board = await tx.board.create({
      data: { workspaceId: ctx.workspaceId, projectId, name: input.name, kind: input.kind },
      select: boardSelect,
    });
    await writeAudit(tx, ctx, { entityType: "board", entityId: board.id, action: "board.created", after: input });
    return board;
  });
}

/**
 * The board with one column per workflow status, issues ordered by rank.
 * KANBAN boards show every issue not in a completed sprint; SCRUM boards show
 * the issues of the project's active sprint.
 */
export async function get(ctx: TenantContext, boardId: string) {
  const board = await findBoard(ctx.db, boardId);
  const workflow = await getForProject(ctx.db, board.projectId);

  let activeSprint: { id: string; name: string; endDate: Date | null } | null = null;
  let issueFilter: Prisma.IssueWhereInput | null;
  if (board.kind === "SCRUM") {
    activeSprint = await ctx.db.sprint.findFirst({
      where: { projectId: board.projectId, state: "ACTIVE" },
      select: { id: true, name: true, endDate: true },
    });
    // No active sprint: a scrum board has nothing to show.
    issueFilter = activeSprint ? { projectId: board.projectId, sprintId: activeSprint.id } : null;
  } else {
    issueFilter = {
      projectId: board.projectId,
      OR: [{ sprintId: null }, { sprint: { state: { not: "COMPLETED" } } }],
    };
  }

  const issues = issueFilter
    ? await ctx.db.issue.findMany({
        where: issueFilter,
        select: issueCardSelect,
        orderBy: [{ rank: "asc" }, { id: "asc" }],
      })
    : [];

  return {
    ...board,
    activeSprint,
    transitions: workflow.transitions,
    columns: workflow.statuses.map((status) => ({
      status,
      issues: issues.filter((i) => i.statusId === status.id).map(presentIssue),
    })),
  };
}

export async function update(ctx: TenantContext, boardId: string, input: UpdateBoardInput) {
  return ctx.db.$transaction(async (tx) => {
    const before = await findBoard(tx, boardId);
    const board = await tx.board.update({ where: { id: boardId }, data: input, select: boardSelect });
    const changes = diff(before, input);
    if (changes.changed) {
      await writeAudit(tx, ctx, { entityType: "board", entityId: boardId, action: "board.updated", ...changes });
    }
    return board;
  });
}

export async function remove(ctx: TenantContext, boardId: string) {
  await ctx.db.$transaction(async (tx) => {
    const board = await findBoard(tx, boardId);
    await tx.board.delete({ where: { id: boardId } });
    await writeAudit(tx, ctx, {
      entityType: "board",
      entityId: boardId,
      action: "board.deleted",
      before: { name: board.name, kind: board.kind },
    });
  });
}
