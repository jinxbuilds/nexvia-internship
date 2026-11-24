import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./notifications.controller.js";

// Every member reads and marks only their own notifications (enforced in the service).
export const notificationRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/notifications", permission: "workspace:read", handler: controller.list },
  { method: "get", path: "/notifications/unread-count", permission: "workspace:read", handler: controller.unreadCount },
  { method: "post", path: "/notifications/read-all", permission: "workspace:read", handler: controller.markAllRead },
  { method: "post", path: "/notifications/:notificationId/read", permission: "workspace:read", handler: controller.markRead },
];
