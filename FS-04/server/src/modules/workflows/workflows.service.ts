import type { StatusCategory } from "../../generated/prisma/client.js";
import { conflict, notFound } from "../../lib/errors.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import type { TenantContext } from "../../types/express.js";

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

export async function firstStatus(db: TenantTx, projectId: string) {
  const status = await db.workflowStatus.findFirst({
    where: { workflow: { projectId } },
    orderBy: { position: "asc" },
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
