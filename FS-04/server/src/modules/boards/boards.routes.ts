import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./boards.controller.js";

export const boardRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/projects/:projectId/boards", permission: "board:read", handler: controller.list },
  { method: "post", path: "/projects/:projectId/boards", permission: "board:write", handler: controller.create },
  { method: "get", path: "/boards/:boardId", permission: "board:read", handler: controller.get },
  { method: "patch", path: "/boards/:boardId", permission: "board:write", handler: controller.update },
  { method: "delete", path: "/boards/:boardId", permission: "board:write", handler: controller.remove },
];
