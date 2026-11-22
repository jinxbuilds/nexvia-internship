import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import {
  createStatusSchema,
  deleteStatusQuery,
  reorderStatusesSchema,
  setTransitionsSchema,
  updateStatusSchema,
} from "./workflows.schemas.js";
import * as service from "./workflows.service.js";

const projectId = (req: Request) => parseId(req.params.projectId, "Project");
const statusId = (req: Request) => parseId(req.params.statusId, "Status");

export async function get(req: Request, res: Response) {
  res.json(await service.getForProject(ctxOf(req).db, projectId(req)));
}

export async function createStatus(req: Request, res: Response) {
  const id = projectId(req);
  const input = createStatusSchema.parse(req.body);
  res.status(201).json(await service.createStatus(ctxOf(req), id, input));
}

export async function updateStatus(req: Request, res: Response) {
  const id = statusId(req);
  const input = updateStatusSchema.parse(req.body);
  res.json(await service.updateStatus(ctxOf(req), id, input));
}

export async function reorderStatuses(req: Request, res: Response) {
  const id = projectId(req);
  const { statusIds } = reorderStatusesSchema.parse(req.body);
  res.json(await service.reorderStatuses(ctxOf(req), id, statusIds));
}

export async function deleteStatus(req: Request, res: Response) {
  const id = statusId(req);
  const { moveToStatusId } = deleteStatusQuery.parse(req.query);
  res.json(await service.deleteStatus(ctxOf(req), id, moveToStatusId));
}

export async function setTransitions(req: Request, res: Response) {
  const id = projectId(req);
  const input = setTransitionsSchema.parse(req.body);
  res.json(await service.setTransitions(ctxOf(req), id, input));
}
