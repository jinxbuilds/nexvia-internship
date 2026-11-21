import type { NextFunction, Request, Response } from "express";
import { AUTH_COOKIE, verifyToken } from "../auth/tokens.js";
import { unauthorized } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token: unknown = req.cookies?.[AUTH_COOKIE];
  const userId = typeof token === "string" ? verifyToken(token) : null;
  if (!userId) throw unauthorized();

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true },
  });
  if (!user) throw unauthorized();

  req.user = user;
  next();
}
