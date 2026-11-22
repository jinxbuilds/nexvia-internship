import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { removeStaleAttachments } from "./modules/attachments/attachments.service.js";

/** Unconfirmed uploads older than this are removed (upload URLs expire after minutes). */
const STALE_UPLOAD_AGE_MS = 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

function sweepStaleUploads() {
  removeStaleAttachments(STALE_UPLOAD_AGE_MS).catch((err: unknown) => logger.error({ err }, "stale upload sweep failed"));
}

const server = createApp().listen(env.PORT, () => {
  logger.info(`FS-04 API listening on http://localhost:${env.PORT}`);
  sweepStaleUploads();
});
// Every replica runs the sweep; removeStaleAttachments is safe to run concurrently.
const sweepTimer = setInterval(sweepStaleUploads, SWEEP_INTERVAL_MS);
sweepTimer.unref();

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  clearInterval(sweepTimer);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
