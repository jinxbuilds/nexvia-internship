import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { listNotificationsQuery } from "./notifications.schemas.js";
import * as service from "./notifications.service.js";

export async function list(req: Request, res: Response) {
  const query = listNotificationsQuery.parse(req.query);
  res.json(await service.list(ctxOf(req), query));
}

export async function unreadCount(req: Request, res: Response) {
  res.json(await service.unreadCount(ctxOf(req)));
}

export async function markRead(req: Request, res: Response) {
  const id = parseId(req.params.notificationId, "Notification");
  res.json(await service.markRead(ctxOf(req), id));
}

export async function markAllRead(req: Request, res: Response) {
  res.json(await service.markAllRead(ctxOf(req)));
}
