import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { createCommentSchema, listCommentsQuery, updateCommentSchema } from "./comments.schemas.js";
import * as service from "./comments.service.js";

const issueId = (req: Request) => parseId(req.params.issueId, "Issue");
const commentId = (req: Request) => parseId(req.params.commentId, "Comment");

export async function list(req: Request, res: Response) {
  const id = issueId(req);
  const query = listCommentsQuery.parse(req.query);
  res.json(await service.list(ctxOf(req), id, query));
}

export async function create(req: Request, res: Response) {
  const id = issueId(req);
  const { body } = createCommentSchema.parse(req.body);
  res.status(201).json(await service.create(ctxOf(req), id, body));
}

export async function update(req: Request, res: Response) {
  const id = commentId(req);
  const { body } = updateCommentSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), id, body));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), commentId(req));
  res.status(204).end();
}
