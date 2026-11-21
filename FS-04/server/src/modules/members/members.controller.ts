import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { addMemberSchema, updateMemberSchema } from "./members.schemas.js";
import * as service from "./members.service.js";

export async function list(req: Request, res: Response) {
  res.json({ data: await service.list(ctxOf(req)) });
}

export async function add(req: Request, res: Response) {
  const input = addMemberSchema.parse(req.body);
  res.status(201).json(await service.add(ctxOf(req), input));
}

export async function changeRole(req: Request, res: Response) {
  const userId = parseId(req.params.userId, "Member");
  const { role } = updateMemberSchema.parse(req.body);
  res.json(await service.changeRole(ctxOf(req), userId, role));
}

export async function remove(req: Request, res: Response) {
  const userId = parseId(req.params.userId, "Member");
  await service.remove(ctxOf(req), userId);
  res.status(204).end();
}
