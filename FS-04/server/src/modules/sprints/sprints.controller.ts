import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import {
  completeSprintSchema,
  createSprintSchema,
  listSprintsQuery,
  startSprintSchema,
  updateSprintSchema,
} from "./sprints.schemas.js";
import * as service from "./sprints.service.js";

const sprintId = (req: Request) => parseId(req.params.sprintId, "Sprint");

export async function list(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId, "Project");
  const { state } = listSprintsQuery.parse(req.query);
  res.json({ data: await service.list(ctxOf(req), projectId, state) });
}

export async function create(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId, "Project");
  const input = createSprintSchema.parse(req.body);
  res.status(201).json(await service.create(ctxOf(req), projectId, input));
}

export async function get(req: Request, res: Response) {
  res.json(await service.get(ctxOf(req), sprintId(req)));
}

export async function update(req: Request, res: Response) {
  const id = sprintId(req);
  const input = updateSprintSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), id, input));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), sprintId(req));
  res.status(204).end();
}

export async function start(req: Request, res: Response) {
  const id = sprintId(req);
  const input = startSprintSchema.parse(req.body ?? {});
  res.json(await service.start(ctxOf(req), id, input));
}

export async function complete(req: Request, res: Response) {
  const id = sprintId(req);
  const { moveOpenIssuesTo } = completeSprintSchema.parse(req.body ?? {});
  res.json(await service.complete(ctxOf(req), id, moveOpenIssuesTo ?? null));
}
