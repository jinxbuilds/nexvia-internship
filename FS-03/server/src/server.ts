import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { removeStaleUploads } from "./modules/videos/videos.service.js";

const server = createApp().listen(env.PORT, () => {
  logger.info(`FS-03 API listening on http://localhost:${env.PORT}`);
});

// Uploads registered but never confirmed are removed after 24 h. Checked at start-up and hourly;
// running on every replica is harmless because each delete re-checks the status.
const STALE_UPLOAD_CHECK_MS = 60 * 60 * 1000;
const sweepStaleUploads = () =>
  removeStaleUploads().catch((err: unknown) => logger.error({ err }, "stale upload clean-up failed"));
void sweepStaleUploads();
const staleUploadTimer = setInterval(sweepStaleUploads, STALE_UPLOAD_CHECK_MS);
staleUploadTimer.unref();

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  clearInterval(staleUploadTimer);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
