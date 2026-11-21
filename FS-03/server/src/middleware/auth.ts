import type { NextFunction, Request, Response } from "express";
import { AUTH_COOKIE, verifyToken } from "../auth/tokens.js";
import type { Role } from "../generated/prisma/client.js";
import { forbidden, unauthorized } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import type { AuthUser } from "../types/express.js";

/**
 * The user behind the session cookie, or null if there is no valid session.
 * The role is read from the database on every request, so a role change takes
 * effect immediately rather than when the token expires.
 */
export async function userFromRequest(req: Request): Promise<AuthUser | null> {
  const token: unknown = req.cookies?.[AUTH_COOKIE];
  const userId = typeof token === "string" ? verifyToken(token) : null;
  if (!userId) return null;
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, role: true },
  });
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = await userFromRequest(req);
  if (!user) throw unauthorized();
  req.user = user;
  next();
}

/** Sets `req.user` when a valid session exists; never rejects. */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  req.user = (await userFromRequest(req)) ?? undefined;
  next();
}

/** Must run after `requireAuth`. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  };
}

/** Narrowing helper for handlers mounted behind `requireAuth`. */
export function userOf(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
