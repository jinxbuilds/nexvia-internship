import cookieParser from "cookie-parser";
import express, { Router } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { buildRouter, type WorkspaceRoute } from "./lib/routes.js";
import { requireAuth } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { loadWorkspace } from "./middleware/workspace-context.js";
import { authRouter, type AuthRateLimit } from "./modules/auth/auth.routes.js";
import { attachmentRoutes } from "./modules/attachments/attachments.routes.js";
import { auditRoutes } from "./modules/audit/audit.routes.js";
import { billingRoutes, billingWebhookRouter } from "./modules/billing/billing.routes.js";
import { boardRoutes } from "./modules/boards/boards.routes.js";
import { commentRoutes } from "./modules/comments/comments.routes.js";
import { issueRoutes } from "./modules/issues/issues.routes.js";
import { memberRoutes } from "./modules/members/members.routes.js";
import { notificationRoutes } from "./modules/notifications/notifications.routes.js";
import { reportRoutes } from "./modules/reports/reports.routes.js";
import { webhookRoutes } from "./modules/webhooks/webhooks.routes.js";
import { projectRoutes } from "./modules/projects/projects.routes.js";
import { sprintRoutes } from "./modules/sprints/sprints.routes.js";
import { workflowRoutes } from "./modules/workflows/workflows.routes.js";
import { workspaceRoutes, workspacesRouter } from "./modules/workspaces/workspaces.routes.js";

/** Every route under /api/w/:workspaceSlug. Exported for the cross-tenant test suite. */
export const WORKSPACE_ROUTES: readonly WorkspaceRoute[] = [
  ...workspaceRoutes,
  ...memberRoutes,
  ...projectRoutes,
  ...workflowRoutes,
  ...boardRoutes,
  ...issueRoutes,
  ...commentRoutes,
  ...attachmentRoutes,
  ...sprintRoutes,
  ...auditRoutes,
  ...notificationRoutes,
  ...webhookRoutes,
  ...reportRoutes,
  ...billingRoutes,
];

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
  // Before express.json(): the Stripe signature is computed over the raw body.
  app.use("/api/billing/webhook", billingWebhookRouter);
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(pinoHttp({ logger }));

  app.get("/api/health", async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRouter(options.authRateLimit ?? { windowMs: 15 * 60 * 1000, limit: 20 }));
  app.use("/api/workspaces", requireAuth, workspacesRouter);

  const tenant = Router({ mergeParams: true });
  tenant.use(requireAuth, loadWorkspace, buildRouter(WORKSPACE_ROUTES));
  app.use("/api/w/:workspaceSlug", tenant);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
