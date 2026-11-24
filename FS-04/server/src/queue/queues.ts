import { Queue, type JobsOptions } from "bullmq";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { closeProducerConnection, producerConnection } from "./connection.js";

export const QUEUE_NAMES = ["notifications", "webhooks", "reports", "maintenance"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/** Finished jobs are kept for a while for inspection, then trimmed (Redis is small and shared). */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
};

const queues = new Map<QueueName, Queue>();

export function getQueue(name: QueueName): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: producerConnection(),
      prefix: env.QUEUE_PREFIX,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queue.on("error", (err) => logger.warn({ err: err.message, queue: name }, "queue error"));
    queues.set(name, queue);
  }
  return queue;
}

export async function closeQueues(): Promise<void> {
  const open = [...queues.values()];
  queues.clear();
  await Promise.all(open.map((q) => q.close()));
  closeProducerConnection();
}
