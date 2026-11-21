import type { Request, Response } from "express";
import { clearAuthCookie, setAuthCookie, signToken } from "../../auth/tokens.js";
import { unauthorized } from "../../lib/errors.js";
import { userFromRequest } from "../../middleware/auth.js";
import { loginSchema, registerSchema } from "./auth.schemas.js";
import * as authService from "./auth.service.js";

export async function register(req: Request, res: Response) {
  const input = registerSchema.parse(req.body);
  const user = await authService.register(input);
  setAuthCookie(res, signToken(user.id));
  res.status(201).json(user);
}

export async function login(req: Request, res: Response) {
  const input = loginSchema.parse(req.body);
  const user = await authService.login(input);
  setAuthCookie(res, signToken(user.id));
  res.json(user);
}

export function logout(_req: Request, res: Response) {
  clearAuthCookie(res);
  res.status(204).end();
}

export async function me(req: Request, res: Response) {
  if (!req.user) throw unauthorized();
  res.json(await authService.getProfile(req.user.id));
}

/**
 * Like /me, but "not signed in" is a normal answer ({ user: null }, 200) rather
 * than a 401. The client calls this on page load to restore the session.
 */
export async function session(req: Request, res: Response) {
  const user = await userFromRequest(req);
  res.set("Cache-Control", "no-store");
  res.json({ user: user ? await authService.getProfile(user.id) : null });
}
