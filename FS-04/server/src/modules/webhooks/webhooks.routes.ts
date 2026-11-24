import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./webhooks.controller.js";

export const webhookRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/webhooks", permission: "webhook:manage", handler: controller.list },
  { method: "post", path: "/webhooks", permission: "webhook:manage", handler: controller.create },
  { method: "patch", path: "/webhooks/:webhookId", permission: "webhook:manage", handler: controller.update },
  { method: "delete", path: "/webhooks/:webhookId", permission: "webhook:manage", handler: controller.remove },
  { method: "post", path: "/webhooks/:webhookId/rotate-secret", permission: "webhook:manage", handler: controller.rotateSecret },
  { method: "post", path: "/webhooks/:webhookId/test", permission: "webhook:manage", handler: controller.ping },
  { method: "get", path: "/webhooks/:webhookId/deliveries", permission: "webhook:manage", handler: controller.deliveries },
];
