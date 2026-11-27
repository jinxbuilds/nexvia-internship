/**
 * Re-reads a workspace's subscription from the payment provider and applies it, exactly as a
 * provider event would (audited as "billing.reconciled", system actor). For repairing a billing
 * row after a missed or mis-handled webhook.
 *
 *   npm run billing:reconcile -- <workspace-slug>
 *
 * Uses the database and provider keys from the environment (FS-04/.env, or variables already set,
 * e.g. the production values). The domain event it writes is queued by the API's outbox reconcile.
 */
import { billingProvider } from "../src/billing/index.js";
import { prisma } from "../src/lib/prisma.js";
import { tenantClient } from "../src/lib/tenant-prisma.js";
import { applySnapshot } from "../src/modules/billing/billing.core.js";

const slug = process.argv[2];
if (!slug) {
  console.error("Usage: npm run billing:reconcile -- <workspace-slug>");
  process.exit(1);
}

const workspace = await prisma.workspace.findUnique({ where: { slug }, select: { id: true } });
if (!workspace) throw new Error(`No workspace ${slug}`);
const row = await prisma.subscription.findUnique({ where: { workspaceId: workspace.id } });
const provider = billingProvider();
if (!row?.providerSubscriptionId || row.provider !== provider.name) {
  throw new Error(`${slug} has no ${provider.name} subscription to reconcile`);
}

const snapshot = await provider.fetchSubscription(row.providerSubscriptionId);
const events = await tenantClient(prisma, workspace.id).$transaction((tx) =>
  applySnapshot(tx, { workspaceId: workspace.id, userId: null }, provider.name, {
    snapshot,
    occurredAt: new Date(),
    action: "billing.reconciled",
  }),
);
const after = await prisma.subscription.findUniqueOrThrow({ where: { workspaceId: workspace.id } });
console.log(
  `${slug}: ${row.plan}/${row.status} -> ${after.plan}/${after.status}, period end ${after.currentPeriodEnd?.toISOString() ?? "-"}` +
    (events.length ? " (audited)" : " (no change)"),
);
await prisma.$disconnect();
