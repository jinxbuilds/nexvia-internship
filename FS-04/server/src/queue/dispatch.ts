import type { EventType, RecordedEvent } from "../lib/events.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";
import { getQueue, type QueueName } from "./queues.js";

export interface EventJobData {
  eventId: string;
}

interface JobSpec {
  queue: QueueName;
  name: string;
}

const NOTIFY: JobSpec = { queue: "notifications", name: "notify" };
const WEBHOOKS: JobSpec = { queue: "webhooks", name: "fanout" };
const SPRINT_REPORT: JobSpec = { queue: "reports", name: "sprint-report" };

/** Which jobs each event type starts. */
const EVENT_JOBS: Partial<Record<EventType, readonly JobSpec[]>> = {
  "issue.created": [WEBHOOKS],
  "issue.updated": [WEBHOOKS],
  "issue.moved": [WEBHOOKS],
  "issue.assigned": [NOTIFY],
  "comment.created": [NOTIFY, WEBHOOKS],
  "sprint.started": [NOTIFY, WEBHOOKS],
  "sprint.completed": [NOTIFY, WEBHOOKS, SPRINT_REPORT],
  "billing.subscription_updated": [WEBHOOKS],
  "billing.payment_failed": [WEBHOOKS],
  "billing.payment_succeeded": [WEBHOOKS],
};

/**
 * Queues the jobs for one outbox event, then marks it dispatched. Job ids derive from
 * the event id, so dispatching twice while a job is still queued adds nothing; the
 * processors are idempotent for the rare repeat after a job has finished.
 */
export async function dispatchEvent(event: RecordedEvent): Promise<void> {
  for (const job of EVENT_JOBS[event.type] ?? []) {
    await getQueue(job.queue).add(job.name, { eventId: event.id } satisfies EventJobData, {
      jobId: `${job.name}-${event.id}`,
    });
  }
  await prisma.domainEvent.updateMany({ where: { id: event.id, dispatchedAt: null }, data: { dispatchedAt: new Date() } });
}

/** How long a request waits for Redis before leaving its events to the reconcile step. */
const DISPATCH_WAIT_MS = 2000;

/**
 * Called by services after their transaction commits. Never throws: if Redis is
 * unavailable the events stay undispatched in the outbox and are picked up later.
 */
export async function dispatchEvents(events: readonly RecordedEvent[]): Promise<void> {
  if (events.length === 0) return;
  const work = (async () => {
    for (const event of events) await dispatchEvent(event);
  })();
  // The race below handles a failure; this keeps a late one (after the timeout) from going unhandled.
  work.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), DISPATCH_WAIT_MS);
  });
  try {
    const result = await Promise.race([work, timeout]);
    if (result === "timeout") logger.warn({ events: events.length }, "event dispatch is slow; continuing in the background");
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "event dispatch failed; the outbox reconcile will retry");
  } finally {
    clearTimeout(timer);
  }
}

/** Outbox rows younger than this may still be in the middle of their normal dispatch. */
const RECONCILE_MIN_AGE_MS = 10_000;
const RECONCILE_BATCH = 500;

/** Dispatches outbox events that were never queued (Redis was down, or the process stopped). */
export async function reconcileOutbox(now = new Date()): Promise<number> {
  let total = 0;
  for (;;) {
    const pending = await prisma.domainEvent.findMany({
      where: { dispatchedAt: null, createdAt: { lt: new Date(now.getTime() - RECONCILE_MIN_AGE_MS) } },
      select: { id: true, type: true },
      orderBy: { createdAt: "asc" },
      take: RECONCILE_BATCH,
    });
    for (const event of pending) await dispatchEvent({ id: event.id, type: event.type as EventType });
    total += pending.length;
    if (pending.length < RECONCILE_BATCH) break;
  }
  if (total > 0) logger.info({ events: total }, "outbox reconcile dispatched events");
  return total;
}
