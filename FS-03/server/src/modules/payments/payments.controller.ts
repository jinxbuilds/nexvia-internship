import type { Request, Response } from "express";
import { z } from "zod";
import { badRequest } from "../../lib/errors.js";
import { parseId } from "../../lib/validation.js";
import { userOf } from "../../middleware/auth.js";
import * as service from "./payments.service.js";
import { webhookSignatureValid } from "./razorpay.js";

const confirmSchema = z.object({
  orderId: z.string().min(1).max(100),
  paymentId: z.string().min(1).max(100),
  signature: z.string().min(1).max(200),
});

export async function checkout(req: Request, res: Response) {
  res.status(201).json(await service.startCheckout(parseId(req.params.courseId, "Course"), userOf(req)));
}

export async function confirm(req: Request, res: Response) {
  const input = confirmSchema.parse(req.body);
  res.json(await service.confirmCheckout(parseId(req.params.courseId, "Course"), userOf(req), input));
}

/** POST /api/payments/webhook: the body arrives raw (Buffer) because the signature covers the exact bytes. */
export async function webhook(req: Request, res: Response) {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const signature = req.header("x-razorpay-signature");
  if (!signature) throw badRequest("Missing X-Razorpay-Signature header", undefined, "INVALID_WEBHOOK_SIGNATURE");
  if (!webhookSignatureValid(raw, signature)) {
    throw badRequest("Invalid Razorpay webhook signature", undefined, "INVALID_WEBHOOK_SIGNATURE");
  }
  // Razorpay sends a unique id per event; it is what makes a redelivery recognisable.
  const eventId = req.header("x-razorpay-event-id");
  if (!eventId) throw badRequest("Missing X-Razorpay-Event-Id header");
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    throw badRequest("Webhook body is not JSON", undefined, "INVALID_JSON");
  }
  res.status(200).json(await service.applyWebhook(eventId, body as Parameters<typeof service.applyWebhook>[1]));
}
