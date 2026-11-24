import { Worker, type Processor } from "bullmq";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { producerConnection, workerConnection } from "./connection.js";
import { reconcileOutbox } from "./dispatch.js";
import { processMaintenance } from "./processors/maintenance.js";
import { processNotifications } from "./processors/notifications.js";
import { processReports } from "./processors/reports.js";
import { processWebhooks, reconcileDeliveries } from "./processors/webhooks.js";
import { getQueue, type QueueName } from "./queues.js";

const PROCESSORS: Partial<Record<QueueName, { processor: Processor; concurrency: number }>> = {
  notifications: { processor: processNotifications, concurrency: 5 },
  webhooks: { processor: processWebhooks, concurrency: 10 },
  reports: { processor: processReports, concurrency: 2 },
  maintenance: { processor: processMaintenance, concurrency: 1 },
};

/**
 * Repeatable jobs. upsertJobScheduler is idempotent, so every replica can register them
 * at start-up and each run still happens once. Keep every interval at one hour or longer:
 * scheduled jobs wake the Neon database.
 */
export const SCHEDULES = [
  { queue: "maintenance", id: "hourly-maintenance", pattern: "0 * * * *" },
  // Mondays 00:00 UTC: summarise the week that just ended.
  { queue: "reports", id: "weekly-summary", pattern: "0 0 * * 1" },
] as const satisfies readonly { queue: QueueName; id: string; pattern: string }[];

let workers: Worker[] = [];

export function startWorkers(): void {
  if (workers.length > 0) return;
  for (const [queue, config] of Object.entries(PROCESSORS) as [QueueName, (typeof PROCESSORS)[QueueName]][]) {
    if (!config) continue;
    const worker = new Worker(queue, config.processor, {
      connection: workerConnection(),
      prefix: env.QUEUE_PREFIX,
      concurrency: config.concurrency,
    });
    worker.on("failed", (job, err) =>
      logger.warn({ queue, job: job?.name, jobId: job?.id, attempt: job?.attemptsMade, err: err.message }, "job failed"),
    );
    worker.on("error", (err) => logger.warn({ queue, err: err.message }, "worker error"));
    workers.push(worker);
  }
}

export async function stopWorkers(): Promise<void> {
  const running = workers;
  workers = [];
  await Promise.all(running.map((w) => w.close()));
}

export async function registerSchedulers(): Promise<void> {
  for (const s of SCHEDULES) {
    await getQueue(s.queue).upsertJobScheduler(s.id, { pattern: s.pattern, tz: "UTC" }, { name: s.id });
  }
}

/**
 * Re-queues work lost from Redis (outbox events, then pending webhook deliveries) without
 * letting a failure escape: the hourly maintenance job retries it anyway.
 */
export function reconcileSafely(reason: string): void {
  reconcileOutbox()
    .then(() => reconcileDeliveries())
    .catch((err: unknown) => logger.warn({ err: (err as Error).message, reason }, "outbox reconcile failed"));
}

const RECONNECT_DEBOUNCE_MS = 30_000;

/**
 * After Redis comes back (for example ca-redis restarted and lost its queues), dispatch
 * whatever the outbox still holds. Only reacts to reconnects, never on a timer.
 */
export function reconcileOnRedisReconnect(): void {
  const redis = producerConnection();
  let firstReady = true;
  let timer: NodeJS.Timeout | undefined;
  redis.on("ready", () => {
    if (firstReady) {
      firstReady = false;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => reconcileSafely("redis reconnected"), RECONNECT_DEBOUNCE_MS);
    timer.unref();
  });
}
