import type { BillingProvider, Plan, SubscriptionStatus } from "../generated/prisma/client.js";

export interface PlanLimits {
  /** null = unlimited */
  maxProjects: number | null;
  maxMembers: number | null;
}

export interface Price {
  /** In the currency's main unit (dollars, rupees). */
  amount: number;
  currency: "USD" | "INR";
}

/** The single source of truth for what each plan allows and costs. */
export const PLANS: Record<Plan, { name: string; prices: Record<BillingProvider, Price>; limits: PlanLimits }> = {
  FREE: {
    name: "Free",
    prices: { RAZORPAY: { amount: 0, currency: "INR" }, STRIPE: { amount: 0, currency: "USD" } },
    limits: { maxProjects: 2, maxMembers: 5 },
  },
  PRO: {
    name: "Pro",
    prices: { RAZORPAY: { amount: 999, currency: "INR" }, STRIPE: { amount: 12, currency: "USD" } },
    limits: { maxProjects: null, maxMembers: 50 },
  },
};

export type LimitedResource = "projects" | "members";

export function limitFor(plan: Plan, resource: LimitedResource): number | null {
  const limits = PLANS[plan].limits;
  return resource === "projects" ? limits.maxProjects : limits.maxMembers;
}

/** Plans as shown to clients: limits plus the price in the active provider's currency. */
export function plansFor(provider: BillingProvider) {
  return {
    FREE: { name: PLANS.FREE.name, price: PLANS.FREE.prices[provider], limits: PLANS.FREE.limits },
    PRO: { name: PLANS.PRO.name, price: PLANS.PRO.prices[provider], limits: PLANS.PRO.limits },
  };
}

/** Stripe lookup key of the Pro monthly price (created by `npm run stripe:setup`). */
export const PRO_PRICE_LOOKUP_KEY = "fs04_pro_monthly";
/** Tag on the provider objects this app creates (Stripe metadata / Razorpay notes), so setup scripts find them again. */
export const BILLING_APP_TAG = "fs04";

/**
 * Statuses in which a paid plan applies. `past_due` keeps Pro while the provider retries the
 * payment (the UI warns the owner); every other status falls back to Free.
 */
const PAID_STATUSES: ReadonlySet<SubscriptionStatus> = new Set(["active", "trialing", "past_due"]);

export function effectivePlan(subscription: { plan: Plan; status: SubscriptionStatus } | null): Plan {
  if (!subscription) return "FREE";
  return subscription.plan === "PRO" && PAID_STATUSES.has(subscription.status) ? "PRO" : "FREE";
}
