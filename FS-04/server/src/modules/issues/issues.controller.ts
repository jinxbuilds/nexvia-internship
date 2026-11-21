import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import {
  createIssueSchema,
  listIssuesQuery,
  moveIssueSchema,
  setSprintSchema,
  updateIssueSchema,
} from "./issues.schemas.js";
import * as service from "./issues.service.js";

const issueId = (req: Request) => parseId(req.params.issueId, "Issue");

export async function list(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId, "Project");
  const query = listIssuesQuery.parse(req.query);
  res.json(await service.list(ctxOf(req), projectId, query));
}

export async function create(req: Request, res: Response) {
  const projectId = parseId(req.params.projectId, "Project");
  const input = createIssueSchema.parse(req.body);
  res.status(201).json(await service.create(ctxOf(req), projectId, input));
}

export async function get(req: Request, res: Response) {
  res.json(await service.get(ctxOf(req), issueId(req)));
}

export async function update(req: Request, res: Response) {
  const id = issueId(req);
  const input = updateIssueSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), id, input));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), issueId(req));
  res.status(204).end();
}

export async function move(req: Request, res: Response) {
  const id = issueId(req);
  const input = moveIssueSchema.parse(req.body);
  res.json(await service.move(ctxOf(req), id, input));
}

export async function setSprint(req: Request, res: Response) {
  const id = issueId(req);
  const { sprintId } = setSprintSchema.parse(req.body);
  res.json(await service.setSprint(ctxOf(req), id, sprintId));
}
