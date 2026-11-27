import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { authRouter, type AuthRateLimit } from "./modules/auth/auth.routes.js";
import { catalogRouter } from "./modules/catalog/catalog.routes.js";
import { instructorRouter } from "./modules/instructor/instructor.routes.js";
import { certificatesRouter } from "./modules/certificates/certificates.routes.js";
import { learnRouter, lessonsRouter } from "./modules/learning/learning.routes.js";
import { paymentsWebhookRouter } from "./modules/payments/payments.routes.js";
import { liveRouter } from "./modules/live/live.routes.js";
import { reviewRouter } from "./modules/review/review.routes.js";

export interface AppOptions {
  authRateLimit?: AuthRateLimit;
  trustProxyHops?: number;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  // Number of proxies to trust for X-Forwarded-For / -Proto, so req.ip is the real client
  // (rate limiting) and req.secure reflects the browser's HTTPS connection.
  app.set("trust proxy", options.trustProxyHops ?? env.TRUST_PROXY_HOPS);

  app.use(helmet());
  // Before express.json(): the Razorpay webhook signature is computed over the raw body.
  app.use("/api/payments/webhook", paymentsWebhookRouter);
  // Only application/json bodies are parsed here; video uploads are streamed raw.
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(pinoHttp({ logger }));

  app.get("/api/health", async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRouter(options.authRateLimit ?? { windowMs: 15 * 60 * 1000, limit: 20 }));
  app.use("/api/courses", catalogRouter);
  app.use("/api/instructor", instructorRouter);
  app.use("/api/admin", reviewRouter);
  app.use("/api/learn", learnRouter);
  app.use("/api/lessons", lessonsRouter);
  app.use("/api/certificates", certificatesRouter);
  app.use("/api/live-sessions", liveRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
