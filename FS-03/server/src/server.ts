import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { reconcileTranscodes } from "./modules/videos/transcode.service.js";
import { removeStaleUploads } from "./modules/videos/videos.service.js";
import { closeTranscodeQueue } from "./queue/transcode-queue.js";
import { requirePlaybackSigning } from "./storage/index.js";

requirePlaybackSigning();

const server = createApp().listen(env.PORT, () => {
  logger.info(`FS-03 API listening on http://localhost:${env.PORT}`);
});

// Uploads registered but never confirmed are removed after 24 h. Checked at start-up and hourly;
// running on every replica is harmless because each delete re-checks the status.
const STALE_UPLOAD_CHECK_MS = 60 * 60 * 1000;
const sweepStaleUploads = () =>
  removeStaleUploads().catch((err: unknown) => logger.error({ err }, "stale upload clean-up failed"));
// Redis keeps no data across restarts, so videos still waiting for (or stuck in) transcoding are
// queued again at start-up and hourly; queuing is idempotent per asset. See reconcileTranscodes.
const reconcile = () => reconcileTranscodes().catch((err: unknown) => logger.error({ err }, "transcode reconciliation failed"));
const housekeeping = () => Promise.all([sweepStaleUploads(), reconcile()]);
void housekeeping();
const staleUploadTimer = setInterval(housekeeping, STALE_UPLOAD_CHECK_MS);
staleUploadTimer.unref();

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  clearInterval(staleUploadTimer);
  server.close(async () => {
    await closeTranscodeQueue();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
