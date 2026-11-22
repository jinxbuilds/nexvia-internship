import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./comments.controller.js";

export const commentRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/issues/:issueId/comments", permission: "comment:read", handler: controller.list },
  { method: "post", path: "/issues/:issueId/comments", permission: "comment:write", handler: controller.create },
  // Author-only edit and author-or-moderator delete are checked in the service.
  { method: "patch", path: "/comments/:commentId", permission: "comment:write", handler: controller.update },
  { method: "delete", path: "/comments/:commentId", permission: "comment:write", handler: controller.remove },
];
