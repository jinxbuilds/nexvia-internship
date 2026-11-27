import type { Request, Response } from "express";
import { userOf } from "../../middleware/auth.js";
import { revenueReport } from "./revenue.service.js";

/** GET /api/instructor/revenue: the caller's own courses. */
export async function instructorRevenue(req: Request, res: Response) {
  res.json(await revenueReport({ instructorId: userOf(req).id }));
}

/** GET /api/admin/revenue: platform totals. */
export async function platformRevenue(_req: Request, res: Response) {
  res.json(await revenueReport(null));
}
