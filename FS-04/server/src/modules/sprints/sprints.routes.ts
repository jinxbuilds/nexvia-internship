import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./sprints.controller.js";

export const sprintRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/projects/:projectId/sprints", permission: "sprint:read", handler: controller.list },
  { method: "post", path: "/projects/:projectId/sprints", permission: "sprint:write", handler: controller.create },
  { method: "get", path: "/sprints/:sprintId", permission: "sprint:read", handler: controller.get },
  { method: "patch", path: "/sprints/:sprintId", permission: "sprint:write", handler: controller.update },
  { method: "delete", path: "/sprints/:sprintId", permission: "sprint:write", handler: controller.remove },
  { method: "post", path: "/sprints/:sprintId/start", permission: "sprint:write", handler: controller.start },
  { method: "post", path: "/sprints/:sprintId/complete", permission: "sprint:write", handler: controller.complete },
];
