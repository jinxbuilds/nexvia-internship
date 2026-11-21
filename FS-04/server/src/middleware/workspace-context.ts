import type { NextFunction, Request, Response } from "express";
import { can, type Permission } from "../auth/permissions.js";
import { forbidden, notFound, unauthorized } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { tenantClient } from "../lib/tenant-prisma.js";
import type { TenantContext } from "../types/express.js";

/**
 * Resolves `:workspaceSlug` and the caller's membership. Non-members get 404 so
 * the existence of other workspaces is not revealed.
 */
export async function loadWorkspace(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) throw unauthorized();
  const slug = req.params.workspaceSlug;
  if (typeof slug !== "string") throw notFound("Workspace");

  const membership = await prisma.membership.findFirst({
    where: { userId: req.user.id, workspace: { slug } },
    select: { role: true, workspaceId: true },
  });
  if (!membership) throw notFound("Workspace");

  req.ctx = {
    userId: req.user.id,
    workspaceId: membership.workspaceId,
    workspaceSlug: slug,
    role: membership.role,
    db: tenantClient(prisma, membership.workspaceId),
  };
  next();
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.ctx) throw notFound("Workspace");
    if (!can(req.ctx.role, permission)) throw forbidden();
    next();
  };
}

/** Narrowing helper for handlers mounted behind `loadWorkspace`. */
export function ctxOf(req: Request): TenantContext {
  if (!req.ctx) throw notFound("Workspace");
  return req.ctx;
}
