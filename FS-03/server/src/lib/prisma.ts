import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

export const prisma = new PrismaClient({
  adapter,
  transactionOptions: { timeout: env.DB_TRANSACTION_TIMEOUT_MS },
});

export type PrismaDb = typeof prisma;
/** A client usable both outside and inside `prisma.$transaction(async (tx) => ...)`. */
export type Db = Omit<PrismaDb, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
