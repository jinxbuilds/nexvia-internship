import { Router } from "express";
import { optionalAuth, requireAuth, requireRole } from "../../middleware/auth.js";
import * as c from "./catalog.controller.js";

/** Mounted at /api/courses. Browsing is public; enrolling needs a student account. */
export const catalogRouter = Router();

catalogRouter.get("/", c.search);
catalogRouter.get("/categories", c.categories);
catalogRouter.get("/:slug", optionalAuth, c.detail);
catalogRouter.post("/:courseId/enroll", requireAuth, requireRole("STUDENT"), c.enroll);
