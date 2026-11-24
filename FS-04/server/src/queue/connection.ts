import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/** A connection for a BullMQ worker: workers block on Redis and must retry forever. */
export function workerConnection(): Redis {
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  redis.on("error", (err) => logger.warn({ err: err.message }, "redis worker connection error"));
  return redis;
}

let producer: Redis | null = null;

/**
 * The API's connection for adding jobs, opened on first use and shared by every queue.
 * Commands fail fast instead of piling up while Redis is down; events that could not be
 * queued stay in the outbox and are dispatched by the reconcile step.
 */
export function producerConnection(): Redis {
  if (!producer) {
    producer = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 5000 });
    producer.on("error", (err) => logger.warn({ err: err.message }, "redis connection error"));
  }
  return producer;
}

export function closeProducerConnection(): void {
  producer?.disconnect();
  producer = null;
}
