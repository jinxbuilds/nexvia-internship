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
  // Reverse proxies in front of the API. Production on Vercel + Azure Container Apps is 2
  // (Vercel edge, then the Container Apps ingress); a single ingress or local compose is 1.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  // Interactive transaction timeout. Prisma's default (5 s) suits the API next to its database;
  // a remote one-off run such as seeding over a high-latency link may need more.
  DB_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
  UPLOADS_DIR: z
    .string()
    .default("uploads")
    .transform((dir) => path.resolve(serverRoot, dir)),
  // VideoAsset.sizeBytes is a 32-bit integer column.
  MAX_VIDEO_BYTES: z.coerce.number().int().positive().max(2_147_483_647).default(500 * 1024 * 1024),

  // Video storage driver: "local" (disk, the default for development and tests) or "s3"
  // (private S3 bucket, direct browser uploads, playback through CloudFront signed URLs).
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_BUCKET: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).optional(),
  // Read by the AWS SDK's default credential chain; listed here so a missing value fails at start-up.
  AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
  AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  CLOUDFRONT_DOMAIN: z.string().min(1).optional(),
  CLOUDFRONT_KEY_PAIR_ID: z.string().min(1).optional(),
  // PEM private key of the CloudFront key group's public key, base64-encoded onto one line.
  CLOUDFRONT_PRIVATE_KEY_BASE64: z.string().min(1).optional(),
  S3_UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().max(7 * 24 * 3600).default(900),
  CLOUDFRONT_URL_TTL_SECONDS: z.coerce.number().int().positive().default(1800),
}).superRefine((value, ctx) => {
  if (value.STORAGE_DRIVER !== "s3") return;
  const required = [
    "S3_BUCKET",
    "S3_REGION",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "CLOUDFRONT_DOMAIN",
    "CLOUDFRONT_KEY_PAIR_ID",
    "CLOUDFRONT_PRIVATE_KEY_BASE64",
  ] as const;
  for (const key of required) {
    if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: "required when STORAGE_DRIVER=s3" });
  }
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
