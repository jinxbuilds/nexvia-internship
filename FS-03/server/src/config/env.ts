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

  // BullMQ. Redis may be shared with other apps, so every key starts with QUEUE_PREFIX.
  REDIS_URL: z.url(),
  QUEUE_PREFIX: z.string().regex(/^[a-z0-9-]+$/, "lowercase letters, digits and dashes only").default("fs03"),
  // Transcoding worker. The binaries are on PATH in the Docker image.
  FFMPEG_PATH: z.string().min(1).default("ffmpeg"),
  FFPROBE_PATH: z.string().min(1).default("ffprobe"),
  // A PROCESSING asset older than this whose job holds no lock is treated as abandoned
  // (worker replica killed mid-job). Must exceed the Container Apps Job replica timeout (60 min).
  TRANSCODE_STUCK_AFTER_MS: z.coerce.number().int().positive().default(70 * 60 * 1000),
  // Azure resource id of the Manual-trigger Container Apps Job that runs the worker. When set,
  // the API starts an execution after queuing a transcode (managed identity, see job-starter.ts).
  // Unset locally, where the worker runs continuously.
  TRANSCODE_JOB_RESOURCE_ID: z
    .string()
    .regex(/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.App\/jobs\/[^/]+$/, "an Azure Container Apps Job resource id")
    .optional(),
  // Injected by Container Apps when the app has a managed identity.
  IDENTITY_ENDPOINT: z.url().optional(),
  IDENTITY_HEADER: z.string().min(1).optional(),

  // Razorpay Checkout for paid courses. Test mode only: a key id that is not rzp_test_ is refused.
  // The account is shared with FS-04, so every FS-03 order carries notes.app = "fs03".
  RAZORPAY_KEY_ID: z
    .string()
    .min(1)
    .refine((v) => v.startsWith("rzp_test_"), "RAZORPAY_KEY_ID must be a test-mode key id (rzp_test_...)")
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().min(8).optional(),
  // Secret entered when creating the webhook in the Razorpay dashboard.
  RAZORPAY_WEBHOOK_SECRET: z.string().min(16, "RAZORPAY_WEBHOOK_SECRET must be at least 16 characters").optional(),

  // LiveKit Cloud project for live classes. All three are needed to start or join a class; without
  // them the live endpoints answer 503 and the rest of the API is unaffected.
  LIVEKIT_URL: z.string().regex(/^wss?:\/\/.+/, "a ws:// or wss:// URL").optional(),
  LIVEKIT_API_KEY: z.string().min(1).optional(),
  LIVEKIT_API_SECRET: z.string().min(1).optional(),
  // Join tokens only matter while connecting (and reconnecting), so they are short-lived.
  LIVEKIT_TOKEN_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(600),

  // Public address of the web app; printed on certificates as the verification link.
  APP_BASE_URL: z.url().optional(),
  // How long a certificate download link stays valid.
  CERTIFICATE_URL_TTL_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
}).superRefine((value, ctx) => {
  if (value.STORAGE_DRIVER !== "s3") return;
  // The CloudFront values are checked by the API at start-up (requirePlaybackSigning): the
  // transcoding worker never signs playback URLs, so it is not given the private key.
  const required = ["S3_BUCKET", "S3_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] as const;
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
