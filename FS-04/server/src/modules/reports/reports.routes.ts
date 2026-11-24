import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./reports.controller.js";

export const reportRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/reports/sprints", permission: "report:read", handler: controller.listSprintReports },
  { method: "get", path: "/reports/sprints/:sprintId", permission: "report:read", handler: controller.getSprintReport },
  { method: "get", path: "/reports/sprints/:sprintId/csv", permission: "report:read", handler: controller.downloadSprintReport },
  { method: "get", path: "/reports/weekly", permission: "report:read", handler: controller.listWeeklySummaries },
];
