import { Router, type RequestHandler } from "express";
import type { Permission } from "../auth/permissions.js";
import { requirePermission } from "../middleware/workspace-context.js";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

/**
 * A workspace-scoped route. Paths are relative to `/api/w/:workspaceSlug`.
 * Declaring routes as data gives one place to read each route's permission and
 * lets the cross-tenant test suite enumerate every endpoint.
 */
export interface WorkspaceRoute {
  method: HttpMethod;
  path: string;
  permission: Permission;
  handler: RequestHandler;
}

export function buildRouter(routes: readonly WorkspaceRoute[]): Router {
  const router = Router({ mergeParams: true });
  for (const r of routes) {
    router[r.method](r.path, requirePermission(r.permission), r.handler);
  }
  return router;
}
