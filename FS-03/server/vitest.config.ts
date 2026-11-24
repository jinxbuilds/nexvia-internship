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
    env: { NODE_ENV: "test", DATABASE_URL: testUrl, UPLOADS_DIR: testUploads, QUEUE_PREFIX: "fs03-test" },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
