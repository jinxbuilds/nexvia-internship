import type { Request, Response } from "express";
import { z } from "zod";
import { userOf } from "../../middleware/auth.js";
import { parseId } from "../../lib/validation.js";
import * as payouts from "./payouts.service.js";

const listQuery = z.object({
  status: z.enum(["PENDING", "HELD", "PAID"]).optional(),
  instructorId: z.uuid().optional(),
});
const text = (max: number) => z.string().trim().max(max);
const holdSchema = z.object({ note: text(500).optional() });
const releaseSchema = z.object({});
const paySchema = z.object({
  reference: text(120).min(1, "Enter the payment reference (for example a UTR or transfer id)"),
  note: text(500).optional(),
});

/** GET /api/instructor/payouts: the caller's own payout history. */
export async function mine(req: Request, res: Response) {
  res.json(await payouts.instructorPayouts(userOf(req).id));
}

/** GET /api/admin/payouts */
export async function list(req: Request, res: Response) {
  res.json(await payouts.adminPayouts(listQuery.parse(req.query)));
}

const payoutId = (req: Request) => parseId(req.params.payoutId, "Payout");

export async function hold(req: Request, res: Response) {
  res.json(await payouts.transition(payoutId(req), userOf(req).id, "hold", holdSchema.parse(req.body ?? {})));
}

export async function release(req: Request, res: Response) {
  releaseSchema.parse(req.body ?? {});
  res.json(await payouts.transition(payoutId(req), userOf(req).id, "release", {}));
}

export async function pay(req: Request, res: Response) {
  res.json(await payouts.transition(payoutId(req), userOf(req).id, "pay", paySchema.parse(req.body ?? {})));
}
