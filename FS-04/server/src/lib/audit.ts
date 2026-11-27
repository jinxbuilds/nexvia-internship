import type { Prisma } from "../generated/prisma/client.js";
import type { TenantTx } from "./tenant-prisma.js";

export type AuditEntity =
  | "workspace"
  | "member"
  | "project"
  | "board"
  | "issue"
  | "sprint"
  | "workflow"
  | "comment"
  | "attachment"
  | "webhook"
  | "billing";

/** Who a change is recorded for: a member, or the system (userId null, e.g. a Stripe webhook). */
export interface ActorContext {
  workspaceId: string;
  userId: string | null;
}

export interface AuditEntry {
  entityType: AuditEntity;
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
}

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  // Round-trip through JSON so Dates become ISO strings and undefined keys drop out.
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Writes an audit row. Always call it inside the same transaction as the change. */
export async function writeAudit(tx: TenantTx, ctx: ActorContext, entry: AuditEntry): Promise<void> {
  await tx.auditLog.create({
    data: {
      workspaceId: ctx.workspaceId,
      actorId: ctx.userId,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      before: toJson(entry.before),
      after: toJson(entry.after),
    },
  });
}

/** Picks only the keys whose values changed, for compact before/after snapshots. */
export function diff<T extends Record<string, unknown>>(before: T, patch: Partial<T>) {
  const b: Partial<T> = {};
  const a: Partial<T> = {};
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (patch[key] === undefined) continue;
    const prev = before[key] instanceof Date ? (before[key] as Date).toISOString() : before[key];
    const next = patch[key] instanceof Date ? (patch[key] as Date).toISOString() : patch[key];
    if (prev !== next) {
      b[key] = before[key];
      a[key] = patch[key];
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}
