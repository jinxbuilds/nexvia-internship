import { UnrecoverableError, Worker } from "bullmq";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { closeTranscodeQueue, transcodeQueue, TRANSCODE_QUEUE, workerConnection, type TranscodeJobData } from "./queue/transcode-queue.js";
import { storage } from "./storage/index.js";
import { processTranscode, TranscodeError } from "./transcode/processor.js";

/**
 * The transcoding worker: a separate process, never the API.
 *
 *   npm run worker                    keeps running (local development, docker compose)
 *   node dist/worker.js --exit-when-idle
 *                                     exits once the queue is empty (the Azure Container Apps
 *                                     Job, started by the API after it queues a transcode; see
 *                                     src/queue/job-starter.ts)
 */
const exitWhenIdle = process.argv.includes("--exit-when-idle");
const IDLE_POLL_MS = 2000;
const IDLE_EXIT_MS = 10_000;

const connection = workerConnection();
const worker = new Worker<TranscodeJobData>(
  TRANSCODE_QUEUE,
  async (job) => {
    const queueWaitMs = (job.processedOn ?? Date.now()) - job.timestamp;
    logger.info({ assetId: job.data.assetId, attempt: job.attemptsMade + 1, queueWaitMs }, "transcode job started");
    try {
      return await processTranscode(
        { assetId: job.data.assetId, attempt: job.attemptsMade + 1, maxAttempts: job.opts.attempts ?? 1 },
        { storage, binaries: { ffmpegPath: env.FFMPEG_PATH, ffprobePath: env.FFPROBE_PATH }, logger },
      );
    } catch (err) {
      // The asset is already FAILED: tell BullMQ not to retry.
      if (err instanceof TranscodeError && err.final) throw new UnrecoverableError(err.message);
      throw err;
    }
  },
  { connection, prefix: env.QUEUE_PREFIX, concurrency: 1 },
);

worker.on("error", (err) => logger.error({ err }, "worker error"));
worker.on("failed", (job, err) => logger.warn({ assetId: job?.data.assetId, err: err.message }, "transcode job failed"));
logger.info({ queue: TRANSCODE_QUEUE, prefix: env.QUEUE_PREFIX, exitWhenIdle }, "transcode worker started");

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  // close() waits for the job in progress to finish.
  await worker.close();
  await closeTranscodeQueue();
  connection.disconnect();
  await prisma.$disconnect();
  process.exit(code);
}

if (exitWhenIdle) {
  // Retries wait in `delayed` with backoff, and a job abandoned by a dead replica sits in
  // `active` until BullMQ's stalled check moves it back to `wait`; both keep the worker alive.
  let idleSince: number | null = null;
  const timer = setInterval(async () => {
    try {
      const counts = await transcodeQueue().getJobCounts("wait", "active", "delayed", "prioritized");
      const pending = Object.values(counts).reduce((a, b) => a + b, 0);
      if (pending > 0) {
        idleSince = null;
        return;
      }
      idleSince ??= Date.now();
      if (Date.now() - idleSince >= IDLE_EXIT_MS) {
        clearInterval(timer);
        logger.info("queue empty, worker exiting");
        await stop(0);
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, "could not read queue counts");
    }
  }, IDLE_POLL_MS);
}

process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));
