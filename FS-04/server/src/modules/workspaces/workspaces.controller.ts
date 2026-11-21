import type { Request, Response } from "express";
import { unauthorized } from "../../lib/errors.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { createWorkspaceSchema, updateWorkspaceSchema } from "./workspaces.schemas.js";
import * as service from "./workspaces.service.js";

export async function list(req: Request, res: Response) {
  if (!req.user) throw unauthorized();
  res.json({ data: await service.listForUser(req.user.id) });
}

export async function create(req: Request, res: Response) {
  if (!req.user) throw unauthorized();
  const input = createWorkspaceSchema.parse(req.body);
  res.status(201).json(await service.create(req.user.id, input));
}

export async function get(req: Request, res: Response) {
  res.json(await service.get(ctxOf(req)));
}

export async function update(req: Request, res: Response) {
  const { name } = updateWorkspaceSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), name));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req));
  res.status(204).end();
}
