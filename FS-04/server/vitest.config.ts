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
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
