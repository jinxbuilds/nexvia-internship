import { assertWithinLimit } from "../../billing/limits.js";
import { diff, writeAudit } from "../../lib/audit.js";
import { conflict, notFound } from "../../lib/errors.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import { deleteStoredFiles } from "../../storage/index.js";
import type { TenantContext } from "../../types/express.js";
import { storageKeys } from "../attachments/attachments.service.js";
import { createDefaultWorkflow } from "../workflows/workflows.service.js";
import type { CreateProjectInput, UpdateProjectInput } from "./projects.schemas.js";

export const projectSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  createdAt: true,
  updatedAt: true,
} as const;

export async function findProject(db: TenantTx, projectId: string) {
  const project = await db.project.findUnique({ where: { id: projectId }, select: projectSelect });
  if (!project) throw notFound("Project");
  return project;
}

export async function list(ctx: TenantContext) {
  return ctx.db.project.findMany({
    select: { ...projectSelect, _count: { select: { issues: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function get(ctx: TenantContext, projectId: string) {
  const project = await ctx.db.project.findUnique({
    where: { id: projectId },
    select: { ...projectSelect, _count: { select: { issues: true, boards: true, sprints: true } } },
  });
  if (!project) throw notFound("Project");
  return project;
}

/** Creates the project together with its default workflow and a default board. */
export async function create(ctx: TenantContext, input: CreateProjectInput) {
  return ctx.db.$transaction(async (tx) => {
    await assertWithinLimit(tx, ctx, "projects");
    const taken = await tx.project.findFirst({ where: { key: input.key }, select: { id: true } });
    if (taken) throw conflict(`Project key ${input.key} is already used in this workspace`, "KEY_TAKEN");

    const project = await tx.project.create({
      data: { workspaceId: ctx.workspaceId, key: input.key, name: input.name, description: input.description },
      select: projectSelect,
    });
    await createDefaultWorkflow(tx, ctx, project.id);
    await tx.board.create({
      data: { workspaceId: ctx.workspaceId, projectId: project.id, name: `${project.key} board`, kind: "SCRUM" },
    });
    await writeAudit(tx, ctx, {
      entityType: "project",
      entityId: project.id,
      action: "project.created",
      after: { key: project.key, name: project.name },
    });
    return project;
  });
}

export async function update(ctx: TenantContext, projectId: string, input: UpdateProjectInput) {
  return ctx.db.$transaction(async (tx) => {
    const before = await findProject(tx, projectId);
    const project = await tx.project.update({ where: { id: projectId }, data: input, select: projectSelect });
    const changes = diff(before, input);
    if (changes.changed) {
      await writeAudit(tx, ctx, { entityType: "project", entityId: projectId, action: "project.updated", ...changes });
    }
    return project;
  });
}

/**
 * Deletes the project; boards, workflow, sprints, issues, comments and attachment rows
 * cascade with it. Attachment objects are removed from storage after the commit.
 */
export async function remove(ctx: TenantContext, projectId: string) {
  const keys = await ctx.db.$transaction(async (tx) => {
    const project = await findProject(tx, projectId);
    const attachmentKeys = await storageKeys(tx, { issue: { projectId } });
    await tx.project.delete({ where: { id: projectId } });
    await writeAudit(tx, ctx, {
      entityType: "project",
      entityId: projectId,
      action: "project.deleted",
      before: { key: project.key, name: project.name },
    });
    return attachmentKeys;
  });
  await deleteStoredFiles(keys);
}
