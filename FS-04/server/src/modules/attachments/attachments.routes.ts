import type { WorkspaceRoute } from "../../lib/routes.js";
import * as controller from "./attachments.controller.js";

export const attachmentRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/issues/:issueId/attachments", permission: "attachment:read", handler: controller.list },
  {
    method: "post",
    path: "/issues/:issueId/attachments",
    permission: "attachment:write",
    handler: controller.requestUpload,
  },
  // Confirm and the local-driver upload are limited to the uploader in the service.
  { method: "post", path: "/attachments/:attachmentId/confirm", permission: "attachment:write", handler: controller.confirm },
  { method: "put", path: "/attachments/:attachmentId/content", permission: "attachment:write", handler: controller.receiveContent },
  { method: "get", path: "/attachments/:attachmentId/content", permission: "attachment:read", handler: controller.serveContent },
  { method: "get", path: "/attachments/:attachmentId/download", permission: "attachment:read", handler: controller.download },
  // Uploader, or OWNER/ADMIN (attachment:moderate), checked in the service.
  { method: "delete", path: "/attachments/:attachmentId", permission: "attachment:write", handler: controller.remove },
];
