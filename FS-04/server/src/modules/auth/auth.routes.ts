import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../../middleware/auth.js";
import * as controller from "./auth.controller.js";

export interface AuthRateLimit {
  windowMs: number;
  limit: number;
}

export function authRouter(rate: AuthRateLimit): Router {
  const router = Router();
  const credentialsLimiter = rateLimit({
    windowMs: rate.windowMs,
    limit: rate.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many attempts, please try again later" } },
  });

  router.post("/register", credentialsLimiter, controller.register);
  router.post("/login", credentialsLimiter, controller.login);
  router.post("/logout", controller.logout);
  router.get("/me", requireAuth, controller.me);
  router.get("/session", controller.session);
  return router;
}
