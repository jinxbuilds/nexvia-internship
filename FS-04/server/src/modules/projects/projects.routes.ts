import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./projects.controller.js";

export const projectRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/projects", permission: "project:read", handler: controller.list },
  { method: "post", path: "/projects", permission: "project:write", handler: controller.create },
  { method: "get", path: "/projects/:projectId", permission: "project:read", handler: controller.get },
  { method: "patch", path: "/projects/:projectId", permission: "project:write", handler: controller.update },
  { method: "delete", path: "/projects/:projectId", permission: "project:write", handler: controller.remove },
  { method: "get", path: "/projects/:projectId/workflow", permission: "project:read", handler: controller.workflow },
];
