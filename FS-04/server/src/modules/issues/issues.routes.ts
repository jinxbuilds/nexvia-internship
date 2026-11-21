import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./issues.controller.js";

export const issueRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/projects/:projectId/issues", permission: "issue:read", handler: controller.list },
  { method: "post", path: "/projects/:projectId/issues", permission: "issue:write", handler: controller.create },
  { method: "get", path: "/issues/:issueId", permission: "issue:read", handler: controller.get },
  { method: "patch", path: "/issues/:issueId", permission: "issue:write", handler: controller.update },
  { method: "delete", path: "/issues/:issueId", permission: "issue:delete", handler: controller.remove },
  { method: "post", path: "/issues/:issueId/move", permission: "issue:write", handler: controller.move },
  { method: "post", path: "/issues/:issueId/sprint", permission: "issue:write", handler: controller.setSprint },
];
