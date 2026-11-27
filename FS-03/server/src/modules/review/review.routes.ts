import { Router } from "express";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import * as revenue from "../revenue/revenue.controller.js";
import * as c from "./review.controller.js";

/** Mounted at /api/admin. */
export const reviewRouter = Router();
reviewRouter.use(requireAuth, requireRole("ADMIN"));

reviewRouter.get("/revenue", revenue.platformRevenue);
reviewRouter.get("/courses", c.list);
reviewRouter.get("/courses/:courseId", c.get);
reviewRouter.post("/courses/:courseId/approve", c.approve);
reviewRouter.post("/courses/:courseId/reject", c.reject);
