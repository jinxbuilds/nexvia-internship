import { billingProvider } from "../../billing/index.js";
import { effectivePlan, limitFor, plansFor } from "../../billing/plans.js";
import { PaymentSignatureError } from "../../billing/provider.js";
import { env } from "../../config/env.js";
import { badRequest, conflict, notFound, serviceUnavailable } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { dispatchEvents } from "../../queue/dispatch.js";
import type { TenantContext } from "../../types/express.js";
import { applySnapshot } from "./billing.core.js";
import type { ConfirmCheckoutInput } from "./billing.schemas.js";

const rowSelect = {
  provider: true,
  plan: true,
  status: true,
  providerCustomerId: true,
  providerSubscriptionId: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  lastEventAt: true,
} as const;

function usageOf(current: number, limit: number | null) {
  return { current, limit, overLimit: limit !== null && current > limit, atLimit: limit !== null && current >= limit };
}

/** Plan, subscription status and usage against the plan's limits. */
export async function overview(ctx: TenantContext) {
  const provider = billingProvider();
  const [row, projects, members] = await Promise.all([
    ctx.db.subscription.findFirst({ select: rowSelect }),
    ctx.db.project.count(),
    ctx.db.membership.count(),
  ]);
  const plan = effectivePlan(row);
  // A status exists once the provider has reported on the subscription (not for an abandoned checkout).
  const reported = Boolean(row?.lastEventAt);
  return {
    provider: provider.name.toLowerCase() as "razorpay" | "stripe",
    plan,
    status: reported ? row!.status : null,
    currentPeriodEnd: reported ? row!.currentPeriodEnd : null,
    cancelAtPeriodEnd: row?.cancelAtPeriodEnd ?? false,
    billingConfigured: provider.isConfigured(),
    canOpenPortal: Boolean(provider.createPortalSession && row?.providerCustomerId),
    canCancel: plan === "PRO" && Boolean(row?.providerSubscriptionId) && !row?.cancelAtPeriodEnd,
    usage: {
      projects: usageOf(projects, limitFor(plan, "projects")),
      members: usageOf(members, limitFor(plan, "members")),
    },
    plans: plansFor(provider.name),
  };
}

function billingPageUrl(ctx: TenantContext, query = ""): string | null {
  if (!env.APP_BASE_URL) return null;
  return `${env.APP_BASE_URL.replace(/\/$/, "")}/w/${encodeURIComponent(ctx.workspaceSlug)}/settings/billing${query}`;
}

function assertConfigured() {
  const provider = billingProvider();
  if (!provider.isConfigured()) throw serviceUnavailable("Billing is not configured on this server", "BILLING_NOT_CONFIGURED");
  return provider;
}

/** Prepares the provider's checkout for the Pro plan. OWNER only (route permission). */
export async function startCheckout(ctx: TenantContext) {
  const provider = assertConfigured();
  const existing = await ctx.db.subscription.findFirst({ select: rowSelect });
  if (effectivePlan(existing) === "PRO") {
    throw conflict("This workspace is already on Pro", "ALREADY_SUBSCRIBED");
  }
  const [workspace, owner] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId }, select: { name: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { name: true, email: true } }),
  ]);
  const success = billingPageUrl(ctx, "?checkout=success");
  const cancel = billingPageUrl(ctx, "?checkout=cancelled");

  const result = await provider.startCheckout({
    workspaceId: ctx.workspaceId,
    workspaceSlug: ctx.workspaceSlug,
    workspaceName: workspace.name,
    owner,
    existing,
    returnUrls: success && cancel ? { success, cancel } : null,
  });

  // Remember the provider ids, so the provider's events and the payment check can find this workspace.
  const ids = {
    provider: provider.name,
    providerCustomerId: result.customerId ?? (existing?.provider === provider.name ? existing.providerCustomerId : null),
    providerSubscriptionId: result.subscriptionId,
  };
  await ctx.db.subscription.upsert({
    where: { workspaceId: ctx.workspaceId },
    create: { workspaceId: ctx.workspaceId, ...ids },
    update: existing?.lastEventAt && existing.provider === provider.name ? { providerCustomerId: ids.providerCustomerId } : ids,
  });
  return result.start;
}

/**
 * Razorpay: checks the signed payment Checkout returned, then reads the subscription from Razorpay
 * and applies it, so the plan updates even before the webhook arrives. Safe to repeat.
 */
export async function confirmCheckout(ctx: TenantContext, input: ConfirmCheckoutInput) {
  const provider = assertConfigured();
  if (!provider.verifyCheckoutPayment) {
    throw conflict("This payment provider does not confirm payments this way", "UNSUPPORTED_FOR_PROVIDER");
  }
  try {
    provider.verifyCheckoutPayment(input);
  } catch (err) {
    if (err instanceof PaymentSignatureError) throw badRequest("The payment signature does not verify");
    throw err;
  }
  const row = await ctx.db.subscription.findFirst({ select: rowSelect });
  if (!row || row.provider !== provider.name || row.providerSubscriptionId !== input.subscriptionId) {
    throw notFound("Subscription");
  }
  const snapshot = await provider.fetchSubscription(input.subscriptionId);
  const events = await ctx.db.$transaction((tx) =>
    applySnapshot(tx, ctx, provider.name, { snapshot, occurredAt: new Date(), action: "billing.checkout_confirmed" }),
  );
  await dispatchEvents(events);
  return overview(ctx);
}

/** Schedules cancellation at the end of the current billing cycle. OWNER only (route permission). */
export async function cancelAtPeriodEnd(ctx: TenantContext) {
  const provider = assertConfigured();
  const row = await ctx.db.subscription.findFirst({ select: rowSelect });
  if (!row || effectivePlan(row) !== "PRO" || !row.providerSubscriptionId || row.provider !== provider.name) {
    throw conflict("This workspace has no active subscription to cancel", "NO_ACTIVE_SUBSCRIPTION");
  }
  if (row.cancelAtPeriodEnd) throw conflict("Cancellation is already scheduled", "ALREADY_CANCELLING");

  const snapshot = await provider.cancelAtPeriodEnd(row.providerSubscriptionId);
  const events = await ctx.db.$transaction((tx) =>
    applySnapshot(tx, ctx, provider.name, { snapshot, occurredAt: new Date(), action: "billing.cancel_scheduled" }),
  );
  await dispatchEvents(events);
  return overview(ctx);
}

/** Stripe's hosted Customer Portal. OWNER only (route permission). */
export async function openPortal(ctx: TenantContext) {
  const provider = assertConfigured();
  if (!provider.createPortalSession) {
    throw conflict("This payment provider has no customer portal", "UNSUPPORTED_FOR_PROVIDER");
  }
  const returnUrl = billingPageUrl(ctx);
  if (!returnUrl) throw serviceUnavailable("APP_BASE_URL is not configured", "BILLING_NOT_CONFIGURED");
  const row = await ctx.db.subscription.findFirst({ select: rowSelect });
  if (!row?.providerCustomerId || row.provider !== provider.name) {
    throw conflict("This workspace has no billing account yet; upgrade first", "NO_BILLING_ACCOUNT");
  }
  return { url: await provider.createPortalSession({ customerId: row.providerCustomerId, returnUrl }) };
}
