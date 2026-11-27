import path from "node:path";
import { config } from "dotenv";
import { z } from "zod";

// FS-04/.env is shared with docker compose. Values already present in the
// process environment (CI, containers, the test runner) take precedence.
config({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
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

  // Attachment storage: "local" (files under UPLOADS_DIR, for development and tests) or "s3".
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  UPLOADS_DIR: z.string().default(path.resolve(import.meta.dirname, "../../uploads")),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  S3_UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
  S3_DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(10).max(3600).default(60),

  // Background jobs (BullMQ). Redis may be shared with other apps, so every key starts with QUEUE_PREFIX.
  REDIS_URL: z.url(),
  QUEUE_PREFIX: z.string().regex(/^[a-z0-9-]+$/).default("fs04"),
  // Run the BullMQ workers inside this process (the API container); false = enqueue only.
  JOBS_ENABLED: z.stringbool().default(true),

  // Webhooks. Endpoint secrets are stored encrypted with this key (32 bytes, base64).
  WEBHOOK_SECRET_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "WEBHOOK_SECRET_KEY must be 32 bytes encoded as base64"),
  // First retry delay; later retries double it (5 attempts in total).
  WEBHOOK_BACKOFF_MS: z.coerce.number().int().min(1).default(10_000),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(1).max(10_000).default(10_000),
  // Lets webhooks reach loopback addresses (127.0.0.0/8, ::1) only, for the test suite's
  // local receiver. Every other private range stays blocked. Refused in production.
  WEBHOOK_ALLOW_LOOPBACK_TARGETS: z.stringbool().default(false),

  // Billing runs in the providers' TEST MODE only: live keys are refused.
  // Razorpay is the demo provider; the Stripe implementation stays selectable.
  BILLING_PROVIDER: z.enum(["razorpay", "stripe"]).default("razorpay"),
  RAZORPAY_KEY_ID: z
    .string()
    .refine((v) => v.startsWith("rzp_test_"), "RAZORPAY_KEY_ID must be a test-mode key id (rzp_test_...)")
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().min(8).optional(),
  // Set when creating the webhook in the Razorpay dashboard (any random string; ours is 32 bytes).
  RAZORPAY_WEBHOOK_SECRET: z.string().min(16, "RAZORPAY_WEBHOOK_SECRET must be at least 16 characters").optional(),
  STRIPE_SECRET_KEY: z
    .string()
    .refine((v) => v.startsWith("sk_test_"), "STRIPE_SECRET_KEY must be a test-mode key (sk_test_...)")
    .optional(),
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .refine((v) => v.startsWith("whsec_"), "STRIPE_WEBHOOK_SECRET must be a webhook signing secret (whsec_...)")
    .optional(),
  // Origin of the web client, used for Stripe's Checkout and Customer Portal return URLs.
  APP_BASE_URL: z.url().optional(),
}).superRefine((value, ctx) => {
  if (value.NODE_ENV === "production" && value.WEBHOOK_ALLOW_LOOPBACK_TARGETS) {
    ctx.addIssue({ code: "custom", path: ["WEBHOOK_ALLOW_LOOPBACK_TARGETS"], message: "must not be enabled in production" });
  }
  if (value.NODE_ENV === "production") {
    const required =
      value.BILLING_PROVIDER === "stripe"
        ? (["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "APP_BASE_URL"] as const)
        : (["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"] as const);
    for (const key of required) {
      if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required in production with BILLING_PROVIDER=${value.BILLING_PROVIDER}` });
    }
  }
  if (value.STORAGE_DRIVER !== "s3") return;
  for (const key of ["S3_BUCKET", "S3_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] as const) {
    if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when STORAGE_DRIVER=s3` });
  }
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment configuration:\n${problems}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
