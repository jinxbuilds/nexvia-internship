import os from "node:os";
import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "vitest/config";

config({ path: path.resolve(import.meta.dirname, "../.env"), quiet: true });

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is not set (see FS-03/.env.example)");
if (testUrl === process.env.DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL: the test suite truncates every table");
}

// Uploaded test videos go to a throwaway folder, never to the real uploads/ folder.
const testUploads = path.join(os.tmpdir(), "fs03-test-uploads");

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    // All files share one database, so they run one after another.
    fileParallelism: false,
    // Jobs go to the same Redis as development, under their own key prefix.
    env: { NODE_ENV: "test", DATABASE_URL: testUrl, UPLOADS_DIR: testUploads, QUEUE_PREFIX: "fs03-test",
      // Fixed test-mode credentials: payment tests sign requests with these and never reach Razorpay.
      RAZORPAY_KEY_ID: "rzp_test_unitkey",
      RAZORPAY_KEY_SECRET: "unit_test_key_secret",
      RAZORPAY_WEBHOOK_SECRET: "unit_test_webhook_secret_0123456789",
      // Fixed fake LiveKit project: tokens are signed locally, room deletion is replaced in tests.
      LIVEKIT_URL: "wss://fs03-test.livekit.example",
      LIVEKIT_API_KEY: "APItestkey",
      LIVEKIT_API_SECRET: "test-livekit-secret-0123456789abcdef",
      APP_BASE_URL: "https://fs03.example.test",
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
