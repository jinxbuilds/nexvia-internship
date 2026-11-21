import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

/**
 * Unscoped client. Use it only for data that is not tenant-owned (User, Workspace,
 * membership lookups during request setup). Tenant-owned data goes through
 * `tenantClient()` (see tenant-prisma.ts), available as `req.ctx.db`.
 */
export const prisma = new PrismaClient({
  adapter,
  transactionOptions: { timeout: env.DB_TRANSACTION_TIMEOUT_MS },
});

export type PrismaDb = typeof prisma;
