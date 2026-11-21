import { Router } from "express";
import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./workspaces.controller.js";

/** `/api/workspaces` — not tied to one workspace. */
export const workspacesRouter = Router();
workspacesRouter.get("/", controller.list);
workspacesRouter.post("/", controller.create);

/** `/api/w/:workspaceSlug` — the current workspace itself. */
export const workspaceRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/", permission: "workspace:read", handler: controller.get },
  { method: "patch", path: "/", permission: "workspace:update", handler: controller.update },
  { method: "delete", path: "/", permission: "workspace:delete", handler: controller.remove },
];
