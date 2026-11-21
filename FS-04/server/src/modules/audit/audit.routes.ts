import type { Request, Response } from "express";
import type { WorkspaceRoute } from "../../lib/routes.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { list, listAuditQuery } from "./audit.service.js";

async function listAudit(req: Request, res: Response) {
  const query = listAuditQuery.parse(req.query);
  res.json(await list(ctxOf(req), query));
}

export const auditRoutes: WorkspaceRoute[] = [
  { method: "get", path: "/audit-log", permission: "audit:read", handler: listAudit },
];
