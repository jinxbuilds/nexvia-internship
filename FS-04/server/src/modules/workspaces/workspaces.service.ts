import { randomBytes } from "node:crypto";
import { permissionsFor } from "../../auth/permissions.js";
import { writeAudit } from "../../lib/audit.js";
import { conflict } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { deleteStoredFiles } from "../../storage/index.js";
import type { TenantContext } from "../../types/express.js";
import { slugify, type CreateWorkspaceInput } from "./workspaces.schemas.js";

const workspaceFields = { id: true, name: true, slug: true, createdAt: true, updatedAt: true } as const;

export async function listForUser(userId: string) {
  const memberships = await prisma.membership.findMany({
    where: { userId },
    select: { role: true, workspace: { select: workspaceFields } },
    orderBy: { createdAt: "asc" },
  });
  return memberships.map((m) => ({ ...m.workspace, role: m.role }));
}

async function pickFreeSlug(name: string): Promise<string> {
  const base = slugify(name);
  if (!(await prisma.workspace.findUnique({ where: { slug: base }, select: { id: true } }))) return base;
  return `${base.slice(0, 33)}-${randomBytes(3).toString("hex")}`;
}

export async function create(userId: string, input: CreateWorkspaceInput) {
  let slug = input.slug;
  if (slug) {
    const taken = await prisma.workspace.findUnique({ where: { slug }, select: { id: true } });
    if (taken) throw conflict("This workspace URL is already taken", "SLUG_TAKEN");
  } else {
    slug = await pickFreeSlug(input.name);
  }
  const finalSlug = slug;

  return prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: { name: input.name, slug: finalSlug },
      select: workspaceFields,
    });
    await tx.membership.create({ data: { workspaceId: workspace.id, userId, role: "OWNER" } });
    await tx.auditLog.create({
      data: {
        workspaceId: workspace.id,
        actorId: userId,
        entityType: "workspace",
        entityId: workspace.id,
        action: "workspace.created",
        after: { name: workspace.name, slug: workspace.slug },
      },
    });
    return { ...workspace, role: "OWNER" as const };
  });
}

/** The workspace with the caller's role and the permissions that role grants. */
export async function get(ctx: TenantContext) {
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: workspaceFields,
  });
  return { ...workspace, role: ctx.role, permissions: permissionsFor(ctx.role) };
}

export async function update(ctx: TenantContext, name: string) {
  return ctx.db.$transaction(async (tx) => {
    const before = await tx.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId }, select: workspaceFields });
    const workspace = await tx.workspace.update({
      where: { id: ctx.workspaceId },
      data: { name },
      select: workspaceFields,
    });
    if (before.name !== name) {
      await writeAudit(tx, ctx, {
        entityType: "workspace",
        entityId: ctx.workspaceId,
        action: "workspace.updated",
        before: { name: before.name },
        after: { name },
      });
    }
    return { ...workspace, role: ctx.role };
  });
}

/** Deletes the workspace and, via cascading foreign keys, all of its data; then its attachment objects. */
export async function remove(ctx: TenantContext) {
  const keys = await prisma.$transaction(async (tx) => {
    const rows = await tx.attachment.findMany({ where: { workspaceId: ctx.workspaceId }, select: { storageKey: true } });
    await tx.workspace.delete({ where: { id: ctx.workspaceId } });
    return rows.map((r) => r.storageKey);
  });
  await deleteStoredFiles(keys);
}
