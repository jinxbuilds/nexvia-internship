import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { closeQueues } from "./queue/queues.js";
import {
  reconcileOnRedisReconnect,
  reconcileSafely,
  registerSchedulers,
  startWorkers,
  stopWorkers,
} from "./queue/workers.js";

const server = createApp().listen(env.PORT, () => {
  logger.info(`FS-04 API listening on http://localhost:${env.PORT}`);
});

if (env.JOBS_ENABLED) {
  startWorkers();
  registerSchedulers()
    .then(() => logger.info("background job schedulers registered"))
    .catch((err: unknown) => logger.error({ err: (err as Error).message }, "registering job schedulers failed"));
  reconcileSafely("start-up");
  reconcileOnRedisReconnect();
}

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await stopWorkers();
    await closeQueues();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
