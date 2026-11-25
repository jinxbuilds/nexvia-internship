import type { Request, Response } from "express";
import { billingProvider } from "../../billing/index.js";
import { WebhookSignatureError } from "../../billing/provider.js";
import { badRequest } from "../../lib/errors.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { applyWebhook } from "./billing.core.js";
import { confirmCheckoutSchema } from "./billing.schemas.js";
import * as service from "./billing.service.js";

export async function overview(req: Request, res: Response) {
  res.json(await service.overview(ctxOf(req)));
}

export async function checkout(req: Request, res: Response) {
  res.json(await service.startCheckout(ctxOf(req)));
}

export async function confirm(req: Request, res: Response) {
  const input = confirmCheckoutSchema.parse(req.body);
  res.json(await service.confirmCheckout(ctxOf(req), input));
}

export async function cancel(req: Request, res: Response) {
  res.json(await service.cancelAtPeriodEnd(ctxOf(req)));
}

export async function portal(req: Request, res: Response) {
  res.json(await service.openPortal(ctxOf(req)));
}

/** POST /api/billing/webhook — the body arrives raw (Buffer) so the signature can be checked. */
export async function webhook(req: Request, res: Response) {
  const provider = billingProvider();
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  let verified;
  try {
    verified = await provider.verifyWebhook(raw, (name) => req.header(name));
  } catch (err) {
    if (err instanceof WebhookSignatureError) throw badRequest(err.message);
    throw err;
  }
  res.status(200).json(await applyWebhook(provider.name, verified));
}
