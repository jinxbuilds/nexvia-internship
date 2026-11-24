import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "vitest/config";

config({ path: path.resolve(import.meta.dirname, "../.env"), quiet: true });

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is not set (see FS-04/.env.example)");
if (testUrl === process.env.DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL: the test suite truncates every table");
}

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    // All files share one database, so they run one after another.
    fileParallelism: false,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testUrl,
      // Tests use the local-disk attachment driver in a throwaway folder (S3 tests mock the driver).
      STORAGE_DRIVER: "local",
      UPLOADS_DIR: path.join(os.tmpdir(), "fs04-test-uploads"),
      // Real Redis (docker compose), under a prefix of its own so dev queues are untouched.
      QUEUE_PREFIX: "fs04-test",
      WEBHOOK_SECRET_KEY: randomBytes(32).toString("base64"),
      WEBHOOK_BACKOFF_MS: "20",
      WEBHOOK_TIMEOUT_MS: "1000",
      // The webhook tests deliver to a receiver on 127.0.0.1; other private ranges stay blocked.
      WEBHOOK_ALLOW_LOOPBACK_TARGETS: "true",
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
