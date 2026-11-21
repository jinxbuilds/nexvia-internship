import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import * as workflows from "../workflows/workflows.service.js";
import { createProjectSchema, updateProjectSchema } from "./projects.schemas.js";
import * as service from "./projects.service.js";

const projectId = (req: Request) => parseId(req.params.projectId, "Project");

export async function list(req: Request, res: Response) {
  res.json({ data: await service.list(ctxOf(req)) });
}

export async function create(req: Request, res: Response) {
  const input = createProjectSchema.parse(req.body);
  res.status(201).json(await service.create(ctxOf(req), input));
}

export async function get(req: Request, res: Response) {
  res.json(await service.get(ctxOf(req), projectId(req)));
}

export async function update(req: Request, res: Response) {
  const id = projectId(req);
  const input = updateProjectSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), id, input));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), projectId(req));
  res.status(204).end();
}

export async function workflow(req: Request, res: Response) {
  res.json(await workflows.getForProject(ctxOf(req).db, projectId(req)));
}
