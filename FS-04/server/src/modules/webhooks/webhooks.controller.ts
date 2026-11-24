import type { Request, Response } from "express";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { createWebhookSchema, updateWebhookSchema } from "./webhooks.schemas.js";
import * as service from "./webhooks.service.js";

const webhookId = (req: Request) => parseId(req.params.webhookId, "Webhook");

export async function list(req: Request, res: Response) {
  res.json(await service.list(ctxOf(req)));
}

export async function create(req: Request, res: Response) {
  const input = createWebhookSchema.parse(req.body);
  res.status(201).json(await service.create(ctxOf(req), input));
}

export async function update(req: Request, res: Response) {
  const id = webhookId(req);
  const input = updateWebhookSchema.parse(req.body);
  res.json(await service.update(ctxOf(req), id, input));
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), webhookId(req));
  res.status(204).end();
}

export async function rotateSecret(req: Request, res: Response) {
  res.json(await service.rotateSecret(ctxOf(req), webhookId(req)));
}

export async function ping(req: Request, res: Response) {
  res.status(202).json(await service.ping(ctxOf(req), webhookId(req)));
}

export async function deliveries(req: Request, res: Response) {
  res.json(await service.deliveries(ctxOf(req), webhookId(req)));
}
