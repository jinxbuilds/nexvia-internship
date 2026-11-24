import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.js";
import { diff, writeAudit } from "../../lib/audit.js";
import { conflict, HttpError, notFound } from "../../lib/errors.js";
import { WEBHOOK_EVENTS } from "../../lib/events.js";
import { logger } from "../../lib/logger.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import { enqueueDelivery, webhookBody } from "../../queue/processors/webhooks.js";
import type { TenantContext } from "../../types/express.js";
import { checkWebhookUrl, resolveSafeTarget, UnsafeTargetError } from "../../webhooks/safe-target.js";
import { encryptSecret, generateWebhookSecret } from "../../webhooks/secret.js";
import type { CreateWebhookInput, UpdateWebhookInput } from "./webhooks.schemas.js";

export const MAX_WEBHOOKS_PER_WORKSPACE = 10;
const DELIVERY_LOG_SIZE = 50;

// Never includes the secret: it is returned only by create and rotate-secret.
const webhookSelect = {
  id: true,
  url: true,
  events: true,
  enabled: true,
  consecutiveFailures: true,
  disabledReason: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.WebhookSelect;

const deliverySelect = {
  id: true,
  eventId: true,
  eventType: true,
  status: true,
  attempts: true,
  responseStatus: true,
  durationMs: true,
  error: true,
  lastAttemptAt: true,
  deliveredAt: true,
  createdAt: true,
} as const satisfies Prisma.WebhookDeliverySelect;

/** Refuses URLs that are not HTTPS (in production) or that resolve to a non-public address. */
async function assertSafeUrl(raw: string): Promise<string> {
  try {
    const url = checkWebhookUrl(raw);
    await resolveSafeTarget(url);
    return url.toString();
  } catch (err) {
    if (err instanceof UnsafeTargetError) throw new HttpError(400, "UNSAFE_WEBHOOK_URL", err.message);
    throw err;
  }
}

async function findWebhook(db: TenantTx, webhookId: string) {
  const webhook = await db.webhook.findUnique({ where: { id: webhookId }, select: webhookSelect });
  if (!webhook) throw notFound("Webhook");
  return webhook;
}

export async function list(ctx: TenantContext) {
  const data = await ctx.db.webhook.findMany({ select: webhookSelect, orderBy: { createdAt: "asc" } });
  return { data, events: WEBHOOK_EVENTS };
}

/** Creates an endpoint and returns its signing secret, which is never shown again. */
export async function create(ctx: TenantContext, input: CreateWebhookInput) {
  const url = await assertSafeUrl(input.url);
  const secret = generateWebhookSecret();
  const webhook = await ctx.db.$transaction(async (tx) => {
    if ((await tx.webhook.count()) >= MAX_WEBHOOKS_PER_WORKSPACE) {
      throw conflict(`A workspace can have at most ${MAX_WEBHOOKS_PER_WORKSPACE} webhooks`, "WEBHOOK_LIMIT");
    }
    const created = await tx.webhook.create({
      data: {
        workspaceId: ctx.workspaceId,
        url,
        events: input.events,
        secretCiphertext: encryptSecret(secret),
        createdById: ctx.userId,
      },
      select: webhookSelect,
    });
    await writeAudit(tx, ctx, {
      entityType: "webhook",
      entityId: created.id,
      action: "webhook.created",
      after: { url: created.url, events: created.events },
    });
    return created;
  });
  return { ...webhook, secret };
}

export async function update(ctx: TenantContext, webhookId: string, input: UpdateWebhookInput) {
  const url = input.url === undefined ? undefined : await assertSafeUrl(input.url);
  return ctx.db.$transaction(async (tx) => {
    const before = await findWebhook(tx, webhookId);
    const data: Prisma.WebhookUpdateInput = { url, events: input.events, enabled: input.enabled };
    if (input.enabled === true && !before.enabled) {
      data.consecutiveFailures = 0;
      data.disabledReason = null;
    }
    if (input.enabled === false) data.disabledReason = null;
    const webhook = await tx.webhook.update({ where: { id: webhookId }, data, select: webhookSelect });
    const changes = diff(
      { url: before.url, events: before.events.join(","), enabled: before.enabled },
      { url, events: input.events?.join(","), enabled: input.enabled },
    );
    if (changes.changed) {
      await writeAudit(tx, ctx, { entityType: "webhook", entityId: webhookId, action: "webhook.updated", ...changes });
    }
    return webhook;
  });
}

export async function remove(ctx: TenantContext, webhookId: string) {
  await ctx.db.$transaction(async (tx) => {
    const before = await findWebhook(tx, webhookId);
    await tx.webhook.delete({ where: { id: webhookId } });
    await writeAudit(tx, ctx, {
      entityType: "webhook",
      entityId: webhookId,
      action: "webhook.deleted",
      before: { url: before.url, events: before.events },
    });
  });
}

/** Replaces the signing secret; the old one stops working at once. */
export async function rotateSecret(ctx: TenantContext, webhookId: string) {
  const secret = generateWebhookSecret();
  await ctx.db.$transaction(async (tx) => {
    await findWebhook(tx, webhookId);
    await tx.webhook.update({ where: { id: webhookId }, data: { secretCiphertext: encryptSecret(secret) } });
    await writeAudit(tx, ctx, { entityType: "webhook", entityId: webhookId, action: "webhook.secret_rotated" });
  });
  return { secret };
}

/** Sends a "ping" delivery through the normal queue, signing and retry path. */
export async function ping(ctx: TenantContext, webhookId: string) {
  const webhook = await findWebhook(ctx.db, webhookId);
  const now = new Date();
  const body = webhookBody({
    id: randomUUID(),
    type: "ping",
    createdAt: now,
    workspace: { id: ctx.workspaceId, slug: ctx.workspaceSlug },
    data: { webhook: { id: webhook.id, url: webhook.url, events: webhook.events } },
  });
  const delivery = await ctx.db.webhookDelivery.create({
    data: {
      workspaceId: ctx.workspaceId,
      webhookId,
      eventType: "ping",
      payload: body as Prisma.InputJsonValue,
      createdAt: now,
    },
    select: deliverySelect,
  });
  try {
    await enqueueDelivery(delivery.id);
  } catch (err) {
    // The delivery stays PENDING and is queued again by the reconcile step.
    logger.warn({ err: (err as Error).message, deliveryId: delivery.id }, "could not queue webhook ping");
  }
  return delivery;
}

export async function deliveries(ctx: TenantContext, webhookId: string) {
  await findWebhook(ctx.db, webhookId);
  const data = await ctx.db.webhookDelivery.findMany({
    where: { webhookId },
    select: deliverySelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: DELIVERY_LOG_SIZE,
  });
  return { data };
}
