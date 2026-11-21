import type { Role } from "../generated/prisma/client.js";
import type { TenantDb } from "../lib/tenant-prisma.js";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface TenantContext {
  userId: string;
  workspaceId: string;
  workspaceSlug: string;
  role: Role;
  /** Prisma client scoped to this workspace. */
  db: TenantDb;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      ctx?: TenantContext;
    }
  }
}
