import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { authRouter, type AuthRateLimit } from "./modules/auth/auth.routes.js";
import { catalogRouter } from "./modules/catalog/catalog.routes.js";
import { instructorRouter } from "./modules/instructor/instructor.routes.js";
import { learnRouter, lessonsRouter } from "./modules/learning/learning.routes.js";
import { reviewRouter } from "./modules/review/review.routes.js";

export interface AppOptions {
  authRateLimit?: AuthRateLimit;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  // Behind exactly one proxy in production (Vercel rewrite / container ingress).
  app.set("trust proxy", 1);

  app.use(helmet());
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

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
