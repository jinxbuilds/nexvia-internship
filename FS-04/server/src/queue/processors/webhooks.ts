import { UnrecoverableError, type Job } from "bullmq";
import type { Prisma } from "../../generated/prisma/client.js";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { sendWebhookRequest } from "../../webhooks/http.js";
import { checkWebhookUrl, resolveSafeTarget, UnsafeTargetError } from "../../webhooks/safe-target.js";
import { decryptSecret } from "../../webhooks/secret.js";
import { signPayload } from "../../webhooks/signature.js";
import type { EventJobData } from "../dispatch.js";
import { getQueue } from "../queues.js";

export const MAX_ATTEMPTS = 5;
/** Deliveries that fail after all retries, in a row, before the endpoint is switched off. */
export const AUTO_DISABLE_AFTER = 5;
const MAX_ERROR_LENGTH = 500;

interface DeliverJobData {
  deliveryId: string;
}

/** Queues one delivery: 5 attempts, waiting WEBHOOK_BACKOFF_MS, then twice as long each time. */
export async function enqueueDelivery(deliveryId: string): Promise<void> {
  await getQueue("webhooks").add("deliver", { deliveryId } satisfies DeliverJobData, {
    jobId: `deliver-${deliveryId}`,
    attempts: MAX_ATTEMPTS,
    backoff: { type: "exponential", delay: env.WEBHOOK_BACKOFF_MS },
  });
}

/** The JSON body receivers get. `id` identifies the event, so receivers can drop repeats. */
export function webhookBody(input: {
  id: string;
  type: string;
  createdAt: Date;
  workspace: { id: string; slug: string };
  data: unknown;
}) {
  return { id: input.id, type: input.type, createdAt: input.createdAt.toISOString(), workspace: input.workspace, data: input.data };
}

/** Creates one delivery per enabled endpoint subscribed to the event, then queues them. */
async function fanout(job: Job<EventJobData>) {
  const event = await prisma.domainEvent.findUnique({ where: { id: job.data.eventId } });
  if (!event) return { deliveries: 0 };
  const hooks = await prisma.webhook.findMany({
    where: { workspaceId: event.workspaceId, enabled: true, events: { has: event.type } },
    select: { id: true },
  });
  if (hooks.length === 0) return { deliveries: 0 };

  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: event.workspaceId },
    select: { id: true, slug: true },
  });
  const body = webhookBody({ id: event.id, type: event.type, createdAt: event.createdAt, workspace, data: event.payload });
  await prisma.webhookDelivery.createMany({
    data: hooks.map((hook) => ({
      workspaceId: event.workspaceId,
      webhookId: hook.id,
      eventId: event.id,
      eventType: event.type,
      payload: body as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
  const pending = await prisma.webhookDelivery.findMany({
    where: { eventId: event.id, status: "PENDING" },
    select: { id: true },
  });
  for (const delivery of pending) await enqueueDelivery(delivery.id);
  return { deliveries: pending.length };
}

async function recordFinalFailure(webhookId: string) {
  const hook = await prisma.webhook.update({
    where: { id: webhookId },
    data: { consecutiveFailures: { increment: 1 } },
    select: { enabled: true, consecutiveFailures: true },
  });
  if (hook.enabled && hook.consecutiveFailures >= AUTO_DISABLE_AFTER) {
    await prisma.webhook.updateMany({
      where: { id: webhookId, enabled: true },
      data: {
        enabled: false,
        disabledReason: `Disabled automatically after ${AUTO_DISABLE_AFTER} deliveries in a row failed`,
      },
    });
    logger.warn({ webhookId }, "webhook disabled after repeated failures");
  }
}

/** One attempt at sending a delivery. Throwing makes BullMQ retry it with backoff. */
async function deliver(job: Job<DeliverJobData>) {
  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id: job.data.deliveryId },
    include: { webhook: true },
  });
  if (!delivery || delivery.status !== "PENDING") return { skipped: true };
  const { webhook } = delivery;
  if (!webhook.enabled && delivery.eventType !== "ping") {
    await prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: { status: "FAILED", error: "The endpoint is disabled" },
    });
    return { skipped: true };
  }

  const attempt = job.attemptsMade + 1;
  const body = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const started = performance.now();
  let responseStatus: number | null = null;
  let durationMs: number;
  let error: string | null = null;
  let unsafe = false;

  try {
    // Checked again on every attempt: DNS may have changed since the endpoint was saved.
    const target = await resolveSafeTarget(checkWebhookUrl(webhook.url));
    const res = await sendWebhookRequest(target, {
      body,
      timeoutMs: env.WEBHOOK_TIMEOUT_MS,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "nexvia-fs04-webhooks",
        "X-Webhook-Event": delivery.eventType,
        "X-Webhook-Delivery": delivery.id,
        "X-Timestamp": String(timestamp),
        "X-Signature": signPayload(decryptSecret(webhook.secretCiphertext), timestamp, body),
      },
    });
    responseStatus = res.status;
    durationMs = res.durationMs;
    if (res.status >= 300 && res.status < 400) error = `Redirect (HTTP ${res.status}) not followed`;
    else if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (err) {
    durationMs = Math.round(performance.now() - started);
    error = (err as Error).message || "Request failed";
    unsafe = err instanceof UnsafeTargetError;
  }

  const now = new Date();
  if (!error) {
    await prisma.$transaction([
      prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { status: "SUCCEEDED", attempts: attempt, responseStatus, durationMs, error: null, lastAttemptAt: now, deliveredAt: now },
      }),
      prisma.webhook.updateMany({ where: { id: webhook.id, consecutiveFailures: { gt: 0 } }, data: { consecutiveFailures: 0 } }),
    ]);
    return { status: responseStatus };
  }

  // An address that is not public will not become safe on retry.
  const gaveUp = unsafe || attempt >= (job.opts.attempts ?? 1);
  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      status: gaveUp ? "FAILED" : "PENDING",
      attempts: attempt,
      responseStatus,
      durationMs,
      error: error.slice(0, MAX_ERROR_LENGTH),
      lastAttemptAt: now,
    },
  });
  if (gaveUp) await recordFinalFailure(webhook.id);
  throw unsafe ? new UnrecoverableError(error) : new Error(error);
}

export async function processWebhooks(job: Job) {
  if (job.name === "fanout") return fanout(job as Job<EventJobData>);
  if (job.name === "deliver") return deliver(job as Job<DeliverJobData>);
  throw new UnrecoverableError(`Unknown webhooks job ${job.name}`);
}

/** Pending deliveries older than this should have a job; anything younger may be mid-enqueue. */
const RECONCILE_MIN_AGE_MS = 60_000;

/** Re-queues pending deliveries whose job is gone (Redis restarted without persistence). */
export async function reconcileDeliveries(now = new Date()): Promise<number> {
  const pending = await prisma.webhookDelivery.findMany({
    where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - RECONCILE_MIN_AGE_MS) } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 1000,
  });
  let requeued = 0;
  for (const delivery of pending) {
    if (await getQueue("webhooks").getJob(`deliver-${delivery.id}`)) continue;
    await enqueueDelivery(delivery.id);
    requeued++;
  }
  if (requeued > 0) logger.info({ deliveries: requeued }, "re-queued pending webhook deliveries");
  return requeued;
}
