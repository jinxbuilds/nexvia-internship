import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

export const TRANSCODE_QUEUE = "transcode";
/** Attempts per job (first try + 2 retries), with exponential backoff starting at 30 s. */
export const TRANSCODE_ATTEMPTS = 3;
export const TRANSCODE_BACKOFF_MS = 30_000;

export interface TranscodeJobData {
  assetId: string;
}

/**
 * Redis keys BullMQ 6 uses for this queue (checked against the installed version's Lua scripts):
 * new jobs are LPUSHed onto the `wait` LIST, which the Azure KEDA redis scaler watches, and a
 * job being processed holds a `<jobId>:lock` key that its worker keeps renewing.
 */
export const queueKeys = {
  wait: () => `${env.QUEUE_PREFIX}:${TRANSCODE_QUEUE}:wait`,
  lock: (jobId: string) => `${env.QUEUE_PREFIX}:${TRANSCODE_QUEUE}:${jobId}:lock`,
};

/** A connection for BullMQ workers: they block on Redis and must retry forever. */
export function workerConnection(): Redis {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
}

let producer: { redis: Redis; queue: Queue<TranscodeJobData> } | null = null;

/** The API's queue handle, connected on first use. Commands fail fast instead of piling up while Redis is down. */
function getProducer() {
  if (!producer) {
    const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, connectTimeout: 5000 });
    redis.on("error", (err) => logger.warn({ err: err.message }, "redis connection error"));
    const queue = new Queue<TranscodeJobData>(TRANSCODE_QUEUE, { connection: redis, prefix: env.QUEUE_PREFIX });
    queue.on("error", (err) => logger.warn({ err: err.message }, "transcode queue error"));
    producer = { redis, queue };
  }
  return producer;
}

export const transcodeQueue = () => getProducer().queue;
export const queueRedis = () => getProducer().redis;

/**
 * Queues a transcode for the asset. The job id is the asset id, so queuing the same
 * asset again while its job exists is a no-op (BullMQ keeps the existing job).
 * Finished jobs are removed, which lets a later retry queue the asset again.
 */
export async function enqueueTranscode(assetId: string) {
  return transcodeQueue().add(
    "transcode",
    { assetId },
    {
      jobId: assetId,
      attempts: TRANSCODE_ATTEMPTS,
      backoff: { type: "exponential", delay: TRANSCODE_BACKOFF_MS },
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}

/** True while a worker holds the job's lock (it is really being processed). */
export async function isJobLocked(jobId: string): Promise<boolean> {
  return (await queueRedis().exists(queueKeys.lock(jobId))) === 1;
}

export async function closeTranscodeQueue(): Promise<void> {
  if (!producer) return;
  const { queue, redis } = producer;
  producer = null;
  await queue.close();
  redis.disconnect();
}
