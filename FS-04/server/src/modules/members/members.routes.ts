import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./members.controller.js";

export const memberRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/members", permission: "member:read", handler: controller.list },
  { method: "post", path: "/members", permission: "member:manage", handler: controller.add },
  { method: "patch", path: "/members/:userId", permission: "member:manage", handler: controller.changeRole },
  // Any member may remove themselves (leave); removing others is checked in the service.
  { method: "delete", path: "/members/:userId", permission: "member:read", handler: controller.remove },
];
