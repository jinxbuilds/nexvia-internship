import type { StatusCategory } from "../../generated/prisma/client.js";
import { diff, writeAudit } from "../../lib/audit.js";
import { badRequest, conflict, HttpError, notFound } from "../../lib/errors.js";
import { ranksAfter } from "../../lib/rank.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import type { TenantContext } from "../../types/express.js";
import type { CreateStatusInput, SetTransitionsInput, UpdateStatusInput } from "./workflows.schemas.js";

export const DEFAULT_STATUSES: { name: string; category: StatusCategory }[] = [
  { name: "To Do", category: "TODO" },
  { name: "In Progress", category: "IN_PROGRESS" },
  { name: "In Review", category: "IN_PROGRESS" },
  { name: "Done", category: "DONE" },
];

/** Allowed moves of the default workflow (from -> to). Anything else is rejected with 409. */
export const DEFAULT_TRANSITIONS: [from: string, to: string][] = [
  ["To Do", "In Progress"],
  ["In Progress", "To Do"],
  ["In Progress", "In Review"],
  ["In Review", "In Progress"],
  ["In Review", "Done"],
  ["In Progress", "Done"],
  ["Done", "To Do"],
];

export async function createDefaultWorkflow(tx: TenantTx, ctx: TenantContext, projectId: string) {
  const workflow = await tx.workflow.create({
    data: { workspaceId: ctx.workspaceId, projectId, name: "Default workflow" },
  });
  const statuses = await tx.workflowStatus.createManyAndReturn({
    data: DEFAULT_STATUSES.map((s, position) => ({
      workspaceId: ctx.workspaceId,
      workflowId: workflow.id,
      name: s.name,
      category: s.category,
      position,
    })),
  });
  const idByName = new Map(statuses.map((s) => [s.name, s.id]));
  await tx.workflowTransition.createMany({
    data: DEFAULT_TRANSITIONS.map(([from, to]) => ({
      workspaceId: ctx.workspaceId,
      workflowId: workflow.id,
      fromStatusId: idByName.get(from)!,
      toStatusId: idByName.get(to)!,
    })),
  });
  return workflow;
}

export async function getForProject(db: TenantTx, projectId: string) {
  const workflow = await db.workflow.findFirst({
    where: { projectId },
    select: {
      id: true,
      name: true,
      projectId: true,
      statuses: {
        select: { id: true, name: true, category: true, position: true },
        orderBy: { position: "asc" },
      },
      transitions: { select: { id: true, fromStatusId: true, toStatusId: true } },
    },
  });
  if (!workflow) throw notFound("Project");
  return workflow;
}

/** Loads a status and checks it belongs to the given project's workflow. */
export async function findProjectStatus(db: TenantTx, projectId: string, statusId: string) {
  const status = await db.workflowStatus.findFirst({
    where: { id: statusId, workflow: { projectId } },
    select: { id: true, name: true, category: true, workflowId: true, position: true },
  });
  if (!status) throw notFound("Status");
  return status;
}

/** Where new issues start: the first TODO-category status by position. */
export async function firstStatus(db: TenantTx, projectId: string) {
  const status = await db.workflowStatus.findFirst({
    where: { workflow: { projectId }, category: "TODO" },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (!status) throw notFound("Workflow");
  return status;
}

export async function assertTransitionAllowed(
  db: TenantTx,
  workflowId: string,
  from: { id: string; name: string },
  to: { id: string; name: string },
) {
  if (from.id === to.id) return;
  const transition = await db.workflowTransition.findFirst({
    where: { workflowId, fromStatusId: from.id, toStatusId: to.id },
    select: { id: true },
  });
  if (!transition) {
    throw conflict(`Moving an issue from "${from.name}" to "${to.name}" is not allowed by the workflow`, "ILLEGAL_TRANSITION", {
      fromStatusId: from.id,
      toStatusId: to.id,
    });
  }
}

// ---------------------------------------------------------------------------
// Workflow editor (OWNER / ADMIN). Every change runs in one transaction that
// also re-checks the workflow invariants and writes one audit row.
// ---------------------------------------------------------------------------

/** Sprint reports and new-issue placement need each category to exist at least once. */
export const REQUIRED_CATEGORIES: readonly StatusCategory[] = ["TODO", "IN_PROGRESS", "DONE"];

async function assertCategoriesCovered(tx: TenantTx, workflowId: string) {
  const statuses = await tx.workflowStatus.findMany({ where: { workflowId }, select: { category: true } });
  const present = new Set(statuses.map((s) => s.category));
  const missing = REQUIRED_CATEGORIES.filter((c) => !present.has(c));
  if (missing.length > 0) {
    throw conflict(
      `A workflow needs at least one status in each category; missing: ${missing.join(", ")}`,
      "WORKFLOW_CATEGORY_REQUIRED",
      { missing },
    );
  }
}

async function workflowOfProject(tx: TenantTx, projectId: string) {
  const workflow = await tx.workflow.findFirst({ where: { projectId }, select: { id: true } });
  if (!workflow) throw notFound("Project");
  return workflow;
}

async function findStatus(tx: TenantTx, statusId: string) {
  const status = await tx.workflowStatus.findUnique({
    where: { id: statusId },
    select: {
      id: true,
      name: true,
      category: true,
      position: true,
      workflowId: true,
      workflow: { select: { projectId: true } },
    },
  });
  if (!status) throw notFound("Status");
  return status;
}

/** Rewrites positions as 0..n-1 in the given order. */
async function writePositions(tx: TenantTx, statusIds: string[]) {
  for (const [position, id] of statusIds.entries()) {
    await tx.workflowStatus.update({ where: { id }, data: { position } });
  }
}

export async function createStatus(ctx: TenantContext, projectId: string, input: CreateStatusInput) {
  return ctx.db.$transaction(async (tx) => {
    const workflow = await workflowOfProject(tx, projectId);
    const last = await tx.workflowStatus.findFirst({
      where: { workflowId: workflow.id },
      orderBy: { position: "desc" },
      select: { position: true },
    });
    const status = await tx.workflowStatus.create({
      data: {
        workspaceId: ctx.workspaceId,
        workflowId: workflow.id,
        name: input.name,
        category: input.category,
        position: (last?.position ?? -1) + 1,
      },
      select: { id: true, name: true, category: true, position: true },
    });
    await writeAudit(tx, ctx, {
      entityType: "workflow",
      entityId: workflow.id,
      action: "workflow.status_created",
      after: { statusId: status.id, name: status.name, category: status.category, position: status.position },
    });
    return getForProject(tx, projectId);
  });
}

export async function updateStatus(ctx: TenantContext, statusId: string, input: UpdateStatusInput) {
  return ctx.db.$transaction(async (tx) => {
    const status = await findStatus(tx, statusId);
    await tx.workflowStatus.update({ where: { id: statusId }, data: input });
    const changes = diff({ name: status.name, category: status.category }, input);
    if (changes.changed) {
      await assertCategoriesCovered(tx, status.workflowId);
      await writeAudit(tx, ctx, {
        entityType: "workflow",
        entityId: status.workflowId,
        action: "workflow.status_updated",
        before: { statusId, ...changes.before },
        after: { statusId, ...changes.after },
      });
    }
    return getForProject(tx, status.workflow.projectId);
  });
}

export async function reorderStatuses(ctx: TenantContext, projectId: string, statusIds: string[]) {
  return ctx.db.$transaction(async (tx) => {
    const workflow = await workflowOfProject(tx, projectId);
    const current = await tx.workflowStatus.findMany({
      where: { workflowId: workflow.id },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    });
    const known = new Set(current.map((s) => s.id));
    if (!statusIds.every((id) => known.has(id))) throw notFound("Status");
    if (new Set(statusIds).size !== statusIds.length || statusIds.length !== known.size) {
      throw badRequest("statusIds must list every status of the workflow exactly once");
    }
    const nameById = new Map(current.map((s) => [s.id, s.name]));
    const before = current.map((s) => s.name);
    const after = statusIds.map((id) => nameById.get(id)!);
    if (before.join("\u0000") !== after.join("\u0000")) {
      await writePositions(tx, statusIds);
      await writeAudit(tx, ctx, {
        entityType: "workflow",
        entityId: workflow.id,
        action: "workflow.statuses_reordered",
        before: { order: before },
        after: { order: after },
      });
    }
    return getForProject(tx, projectId);
  });
}

/**
 * Deletes a status. Issues still in it must be moved to another status of the
 * same workflow (`moveToStatusId`); they are appended to the end of that column.
 * This administrative move does not go through the transition matrix.
 * Transitions from/to the status are removed by the foreign-key cascade.
 */
export async function deleteStatus(ctx: TenantContext, statusId: string, moveToStatusId?: string) {
  return ctx.db.$transaction(async (tx) => {
    const status = await findStatus(tx, statusId);
    const projectId = status.workflow.projectId;
    const issues = await tx.issue.findMany({
      where: { statusId },
      orderBy: [{ rank: "asc" }, { id: "asc" }],
      select: { id: true },
    });

    let target: { id: string; name: string } | null = null;
    if (issues.length > 0) {
      if (!moveToStatusId) {
        throw new HttpError(
          400,
          "MOVE_TARGET_REQUIRED",
          `"${status.name}" still has ${issues.length} issue(s); choose a status to move them to`,
          { issueCount: issues.length },
        );
      }
      if (moveToStatusId === statusId) throw badRequest("Issues cannot be moved to the status being deleted");
      target = await findProjectStatus(tx, projectId, moveToStatusId);

      const last = await tx.issue.findFirst({
        where: { statusId: target.id },
        orderBy: [{ rank: "desc" }, { id: "desc" }],
        select: { rank: true },
      });
      const ranks = ranksAfter(last?.rank ?? null, issues.length);
      for (const [i, issue] of issues.entries()) {
        await tx.issue.update({ where: { id: issue.id }, data: { statusId: target.id, rank: ranks[i]! } });
      }
    }

    const removedTransitions = await tx.workflowTransition.count({
      where: { OR: [{ fromStatusId: statusId }, { toStatusId: statusId }] },
    });
    await tx.workflowStatus.delete({ where: { id: statusId } });
    const remaining = await tx.workflowStatus.findMany({
      where: { workflowId: status.workflowId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    await writePositions(
      tx,
      remaining.map((s) => s.id),
    );
    await assertCategoriesCovered(tx, status.workflowId);

    await writeAudit(tx, ctx, {
      entityType: "workflow",
      entityId: status.workflowId,
      action: "workflow.status_deleted",
      before: { statusId, name: status.name, category: status.category, position: status.position },
      after: {
        movedIssueCount: issues.length,
        movedToStatusId: target?.id ?? null,
        movedToStatus: target?.name ?? null,
        removedTransitions,
      },
    });
    return getForProject(tx, projectId);
  });
}

const pairKey = (t: { fromStatusId: string; toStatusId: string }) => `${t.fromStatusId}>${t.toStatusId}`;

/** Replaces the allowed-transition matrix of a project's workflow. */
export async function setTransitions(ctx: TenantContext, projectId: string, input: SetTransitionsInput) {
  return ctx.db.$transaction(async (tx) => {
    const workflow = await workflowOfProject(tx, projectId);
    const statuses = await tx.workflowStatus.findMany({
      where: { workflowId: workflow.id },
      select: { id: true, name: true },
    });
    const nameById = new Map(statuses.map((s) => [s.id, s.name]));

    const wanted = new Map<string, { fromStatusId: string; toStatusId: string }>();
    for (const t of input.transitions) {
      if (!nameById.has(t.fromStatusId) || !nameById.has(t.toStatusId)) throw notFound("Status");
      if (t.fromStatusId === t.toStatusId) throw badRequest("A transition must connect two different statuses");
      wanted.set(pairKey(t), t);
    }

    const existing = await tx.workflowTransition.findMany({
      where: { workflowId: workflow.id },
      select: { fromStatusId: true, toStatusId: true },
    });
    const label = (t: { fromStatusId: string; toStatusId: string }) =>
      `${nameById.get(t.fromStatusId)} → ${nameById.get(t.toStatusId)}`;
    const before = existing.map(label).sort();
    const after = [...wanted.values()].map(label).sort();

    if (before.join("\u0000") !== after.join("\u0000")) {
      await tx.workflowTransition.deleteMany({ where: { workflowId: workflow.id } });
      await tx.workflowTransition.createMany({
        data: [...wanted.values()].map((t) => ({
          workspaceId: ctx.workspaceId,
          workflowId: workflow.id,
          fromStatusId: t.fromStatusId,
          toStatusId: t.toStatusId,
        })),
      });
      await writeAudit(tx, ctx, {
        entityType: "workflow",
        entityId: workflow.id,
        action: "workflow.transitions_updated",
        before: { transitions: before },
        after: { transitions: after },
      });
    }
    return getForProject(tx, projectId);
  });
}
