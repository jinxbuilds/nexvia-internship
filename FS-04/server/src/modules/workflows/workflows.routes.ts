import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./workflows.controller.js";

export const workflowRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/projects/:projectId/workflow", permission: "project:read", handler: controller.get },
  {
    method: "post",
    path: "/projects/:projectId/workflow/statuses",
    permission: "workflow:write",
    handler: controller.createStatus,
  },
  {
    method: "post",
    path: "/projects/:projectId/workflow/statuses/reorder",
    permission: "workflow:write",
    handler: controller.reorderStatuses,
  },
  {
    method: "patch",
    path: "/projects/:projectId/workflow/transitions",
    permission: "workflow:write",
    handler: controller.setTransitions,
  },
  { method: "patch", path: "/workflow-statuses/:statusId", permission: "workflow:write", handler: controller.updateStatus },
  { method: "delete", path: "/workflow-statuses/:statusId", permission: "workflow:write", handler: controller.deleteStatus },
];
