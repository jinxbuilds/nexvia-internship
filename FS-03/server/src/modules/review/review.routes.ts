import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import * as revenue from "../revenue/revenue.controller.js";
import * as payouts from "../payouts/payouts.controller.js";
import * as c from "./review.controller.js";

/** Mounted at /api/admin. */
export const reviewRouter = Router();
reviewRouter.use(requireAuth, requireRole("ADMIN"));

reviewRouter.get("/revenue", revenue.platformRevenue);
reviewRouter.get("/payouts", payouts.list);
reviewRouter.post("/payouts/:payoutId/hold", payouts.hold);
reviewRouter.post("/payouts/:payoutId/release", payouts.release);
reviewRouter.post("/payouts/:payoutId/pay", payouts.pay);

reviewRouter.get("/manage/courses", c.listAll);
reviewRouter.patch("/manage/courses/:courseId", c.edit);
reviewRouter.delete("/manage/courses/:courseId", c.removeOrArchive);

reviewRouter.get("/courses", c.list);
reviewRouter.get("/courses/:courseId", c.get);
reviewRouter.post("/courses/:courseId/approve", c.approve);
reviewRouter.post("/courses/:courseId/reject", c.reject);
