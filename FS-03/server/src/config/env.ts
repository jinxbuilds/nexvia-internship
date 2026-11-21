import path from "node:path";
import { config } from "dotenv";
import { z } from "zod";

// FS-03/.env is shared with docker compose. Values already present in the
// process environment (CI, containers, the test runner) take precedence.
config({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const serverRoot = path.resolve(import.meta.dirname, "../..");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4100),
  DATABASE_URL: z.url(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
  UPLOADS_DIR: z
    .string()
    .default("uploads")
    .transform((dir) => path.resolve(serverRoot, dir)),
  // VideoAsset.sizeBytes is a 32-bit integer column.
  MAX_VIDEO_BYTES: z.coerce.number().int().positive().max(2_147_483_647).default(500 * 1024 * 1024),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
