import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { HttpError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { TenantScopeError } from "../lib/tenant-prisma.js";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
    });
    return;
  }

  // Malformed JSON body (thrown by express.json()).
  if (err instanceof SyntaxError && "type" in err && err.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "INVALID_JSON", message: "Malformed JSON body" } });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      res.status(409).json({ error: { code: "CONFLICT", message: "A record with these values already exists" } });
      return;
    }
    // P2025: record to update/delete not found (e.g. a scoped where that matched nothing).
    // P2003: a foreign key pointed at a row that does not exist in this workspace.
    if (err.code === "P2025" || err.code === "P2003") {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Resource not found" } });
      return;
    }
  }

  if (err instanceof TenantScopeError) {
    logger.error({ err, url: req.originalUrl }, "tenant scope violation");
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Resource not found" } });
    return;
  }

  logger.error({ err, url: req.originalUrl }, "unhandled error");
  res.status(500).json({ error: { code: "INTERNAL", message: "Internal server error" } });
}
