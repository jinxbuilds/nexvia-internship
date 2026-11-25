import type { Prisma } from "../generated/prisma/client.js";
import type { ActorContext } from "./audit.js";
import type { TenantTx } from "./tenant-prisma.js";

/** Events that workspace webhooks can subscribe to. */
export const WEBHOOK_EVENTS = [
  "issue.created",
  "issue.updated",
  "issue.moved",
  "comment.created",
  "sprint.started",
  "sprint.completed",
  "billing.subscription_updated",
  "billing.payment_failed",
  "billing.payment_succeeded",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** All domain events; `issue.assigned` only drives notifications. */
export type EventType = WebhookEvent | "issue.assigned";

export interface RecordedEvent {
  id: string;
  type: EventType;
}

/**
 * Writes an outbox row. Call it inside the same transaction as the change, and pass
 * the returned events to `dispatchEvents` once the transaction has committed.
 */
export async function recordEvent(
  tx: TenantTx,
  ctx: ActorContext,
  type: EventType,
  payload: Record<string, unknown>,
): Promise<RecordedEvent> {
  const row = await tx.domainEvent.create({
    data: {
      workspaceId: ctx.workspaceId,
      type,
      actorId: ctx.userId,
      // Round-trip through JSON so Dates become ISO strings.
      payload: JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return { id: row.id, type };
}
