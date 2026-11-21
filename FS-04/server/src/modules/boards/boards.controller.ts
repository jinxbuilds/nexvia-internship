import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { createBoardSchema, updateBoardSchema } from "./boards.schemas.js";
import * as service from "./boards.service.js";

const boardId = (req: Request) => parseId(req.params.boardId, "Board");

export async function list(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId, "Project");
  res.json({ data: await service.list(ctxOf(req), projectId) });
}

export async function create(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId, "Project");
  const input = createBoardSchema.parse(req.body);
  res.status(201).json(await service.create(ctxOf(req), projectId, input));
}

export async function get(req: Request, res: Response) {
  res.json(await service.get(ctxOf(req), boardId(req)));
}

export async function update(req: Request, res: Response) {
  const id = boardId(req);
  const input = updateBoardSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), id, input));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), boardId(req));
  res.status(204).end();
}
