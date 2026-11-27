import type { BillingProvider as ProviderName, SubscriptionStatus } from "../../generated/prisma/client.js";
import type { BillingEvent, SubscriptionSnapshot, VerifiedWebhook } from "../../billing/provider.js";
import { diff, writeAudit, type ActorContext } from "../../lib/audit.js";
import { recordEvent, type EventType, type RecordedEvent } from "../../lib/events.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { Prisma, tenantClient, type TenantTx } from "../../lib/tenant-prisma.js";
import { dispatchEvents } from "../../queue/dispatch.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rowSelect = {
  id: true,
  provider: true,
  plan: true,
  status: true,
  providerCustomerId: true,
  providerSubscriptionId: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  lastEventAt: true,
} as const;

/**
 * Finds the workspace a provider object belongs to: by the subscription or customer id we
 * stored, and only then by the workspaceId the object carries in its metadata/notes.
 */
export async function resolveWorkspace(
  provider: ProviderName,
  ids: { subscriptionId: string | null; customerId: string | null; workspaceHint: string | null },
): Promise<string | null> {
  if (ids.subscriptionId) {
    const row = await prisma.subscription.findUnique({
      where: { provider_providerSubscriptionId: { provider, providerSubscriptionId: ids.subscriptionId } },
      select: { workspaceId: true },
    });
    if (row) return row.workspaceId;
  }
  if (ids.customerId) {
    const row = await prisma.subscription.findUnique({
      where: { provider_providerCustomerId: { provider, providerCustomerId: ids.customerId } },
      select: { workspaceId: true },
    });
    if (row) return row.workspaceId;
  }
  if (ids.workspaceHint && UUID.test(ids.workspaceHint)) {
    const ws = await prisma.workspace.findUnique({ where: { id: ids.workspaceHint }, select: { id: true } });
    if (ws) return ws.id;
  }
  return null;
}

/** Locks the workspace's billing row for the rest of the transaction, creating it if needed. */
async function lockRow(tx: TenantTx, workspaceId: string, provider: ProviderName, customerId: string | null) {
  await tx.$queryRaw`SELECT id FROM "Subscription" WHERE "workspaceId" = ${workspaceId}::uuid FOR UPDATE`;
  const existing = await tx.subscription.findFirst({ select: rowSelect });
  if (existing) return existing;
  return tx.subscription.create({
    data: { workspaceId, provider, providerCustomerId: customerId },
    select: rowSelect,
  });
}

/** Writes the audit row and the domain event for a billing change (nothing if nothing changed). */
async function recordChange(
  tx: TenantTx,
  actor: ActorContext,
  row: { id: string } & Record<string, unknown>,
  patch: Record<string, unknown>,
  action: string,
  type: EventType,
  extra: Record<string, unknown> = {},
): Promise<RecordedEvent[]> {
  const changes = diff(row, patch);
  if (!changes.changed && Object.keys(extra).length === 0) return [];
  await writeAudit(tx, actor, {
    entityType: "billing",
    entityId: row.id,
    action,
    before: changes.before,
    after: { ...changes.after, ...extra },
  });
  return [await recordEvent(tx, actor, type, { subscriptionId: row.id, ...changes.after, ...extra })];
}

/**
 * Applies a provider subscription state to the workspace. Provider events may arrive out of
 * order, so a state older than the last one applied is ignored.
 */
export async function applySnapshot(
  tx: TenantTx,
  actor: ActorContext,
  provider: ProviderName,
  input: { snapshot: SubscriptionSnapshot; occurredAt: Date; customerId?: string | null; action?: string },
): Promise<RecordedEvent[]> {
  const row = await lockRow(tx, actor.workspaceId, provider, input.customerId ?? null);
  if (row.lastEventAt && input.occurredAt < row.lastEventAt) {
    logger.info({ subscription: input.snapshot.providerSubscriptionId }, "ignoring an out-of-order billing event");
    return [];
  }
  const { cancelAtPeriodEnd, ...rest } = input.snapshot;
  const patch = {
    ...rest,
    provider,
    ...(input.customerId ? { providerCustomerId: input.customerId } : {}),
    ...(cancelAtPeriodEnd === undefined ? {} : { cancelAtPeriodEnd }),
  };
  await tx.subscription.update({ where: { id: row.id }, data: { ...patch, lastEventAt: input.occurredAt } });
  return recordChange(tx, actor, row, patch, input.action ?? "billing.subscription_updated", "billing.subscription_updated");
}

async function applyPayment(
  tx: TenantTx,
  actor: ActorContext,
  event: Extract<BillingEvent, { kind: "payment" }>,
  subscriptionId: string | null,
): Promise<RecordedEvent[]> {
  const row = await tx.subscription.findFirst({ select: rowSelect });
  if (!row) return [];
  // A payment of an older, replaced subscription changes nothing.
  if (subscriptionId && row.providerSubscriptionId && subscriptionId !== row.providerSubscriptionId) return [];
  if (event.customerId && row.providerCustomerId && event.customerId !== row.providerCustomerId) return [];

  // Providers whose payment events do not move the status (Razorpay) report it through
  // subscription events; their payments are only recorded.
  let status: SubscriptionStatus = row.status;
  if (event.updatesStatus) {
    if (event.outcome === "failed" && (row.status === "active" || row.status === "trialing")) status = "past_due";
    if (event.outcome === "succeeded" && (row.status === "past_due" || row.status === "unpaid" || row.status === "incomplete")) {
      status = "active";
    }
  }
  if (status !== row.status) await tx.subscription.update({ where: { id: row.id }, data: { status } });
  const type = event.outcome === "failed" ? "billing.payment_failed" : "billing.payment_succeeded";
  return recordChange(tx, actor, row, { status }, type, type, event.details);
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export type WebhookResult = { received: true; duplicate?: true; ignored?: string };

/**
 * Applies a verified provider webhook. The ProcessedBillingEvent row is written in the same
 * transaction as the change, so a redelivered event (or a concurrent duplicate) is acknowledged
 * without applying anything twice. Any other failure propagates as a 500 and the provider retries.
 */
export async function applyWebhook(provider: ProviderName, webhook: VerifiedWebhook): Promise<WebhookResult> {
  const key = { provider_eventId: { provider, eventId: webhook.eventId } };
  if (await prisma.processedBillingEvent.findUnique({ where: key, select: { eventId: true } })) {
    return { received: true, duplicate: true };
  }
  const markProcessed = { provider, eventId: webhook.eventId, type: webhook.type };

  try {
    if (webhook.events.length === 0) return { received: true, ignored: "unhandled event type" };

    // Resolve everything that needs the provider's API or a lookup before the transaction.
    const prepared: { workspaceId: string; event: BillingEvent; snapshot?: SubscriptionSnapshot; subscriptionId: string | null }[] = [];
    for (const event of webhook.events) {
      const subscriptionId =
        typeof event.subscriptionId === "function" ? await event.subscriptionId() : event.subscriptionId;
      if (event.kind === "subscription" && !subscriptionId) continue;
      const workspaceId = await resolveWorkspace(provider, {
        subscriptionId,
        customerId: event.customerId,
        workspaceHint: event.workspaceHint,
      });
      if (!workspaceId) continue;
      const snapshot =
        event.kind === "subscription"
          ? typeof event.snapshot === "function"
            ? await event.snapshot(subscriptionId!)
            : event.snapshot
          : undefined;
      prepared.push({ workspaceId, event, snapshot, subscriptionId });
    }

    const workspaceIds = new Set(prepared.map((p) => p.workspaceId));
    if (workspaceIds.size !== 1) {
      if (workspaceIds.size > 1) logger.error({ event: webhook.eventId }, "billing event spans several workspaces; not applied");
      else logger.warn({ event: webhook.eventId, type: webhook.type }, "billing event does not belong to a known workspace");
      await prisma.processedBillingEvent.create({ data: markProcessed });
      return { received: true, ignored: "unknown workspace" };
    }

    const [workspaceId] = workspaceIds as unknown as [string];
    const actor: ActorContext = { workspaceId, userId: null };
    const recorded = await tenantClient(prisma, workspaceId).$transaction(async (tx) => {
      await tx.processedBillingEvent.create({ data: markProcessed });
      const out: RecordedEvent[] = [];
      for (const p of prepared) {
        if (p.event.kind === "subscription" && p.snapshot) {
          out.push(
            ...(await applySnapshot(tx, actor, provider, {
              snapshot: p.snapshot,
              occurredAt: p.event.occurredAt,
              customerId: p.event.customerId,
            })),
          );
        } else if (p.event.kind === "payment") {
          out.push(...(await applyPayment(tx, actor, p.event, p.subscriptionId)));
        }
      }
      return out;
    });
    await dispatchEvents(recorded);
    return { received: true };
  } catch (err) {
    if (isUniqueViolation(err)) return { received: true, duplicate: true };
    throw err;
  }
}
