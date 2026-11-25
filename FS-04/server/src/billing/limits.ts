import { paymentRequired } from "../lib/errors.js";
import type { TenantTx } from "../lib/tenant-prisma.js";
import type { TenantContext } from "../types/express.js";
import { effectivePlan, limitFor, PLANS, type LimitedResource } from "./plans.js";

/** Current plan of the workspace, read inside the caller's transaction. */
export async function currentPlan(tx: TenantTx) {
  const subscription = await tx.subscription.findFirst({ select: { plan: true, status: true } });
  return effectivePlan(subscription);
}

export async function countUsage(tx: TenantTx, resource: LimitedResource): Promise<number> {
  return resource === "projects" ? tx.project.count() : tx.membership.count();
}

/**
 * Throws 402 PLAN_LIMIT_REACHED if adding one more `resource` would exceed the plan.
 * Call it inside the transaction that creates the row. The workspace row is locked first,
 * so two concurrent creates cannot both pass the check.
 *
 * After a downgrade a workspace may already be above its limit: nothing is removed, but
 * nothing new can be added until it is back under the limit or upgrades again.
 */
export async function assertWithinLimit(tx: TenantTx, ctx: TenantContext, resource: LimitedResource): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id = ${ctx.workspaceId}::uuid FOR UPDATE`;
  const plan = await currentPlan(tx);
  const limit = limitFor(plan, resource);
  if (limit === null) return;
  const current = await countUsage(tx, resource);
  if (current < limit) return;

  const noun = resource === "projects" ? "projects" : "members";
  const hint = plan === "FREE" ? " Upgrade to Pro to add more." : "";
  throw paymentRequired(
    `The ${PLANS[plan].name} plan allows ${limit} ${noun}; this workspace has ${current}.${hint}`,
    "PLAN_LIMIT_REACHED",
    { resource, limit, current, plan, upgradePath: `/w/${ctx.workspaceSlug}/settings/billing` },
  );
}
