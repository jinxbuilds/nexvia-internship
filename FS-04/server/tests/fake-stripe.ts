import Stripe from "stripe";
import { PRO_PRICE_LOOKUP_KEY } from "../src/billing/plans.js";
import type { StripeApi } from "../src/billing/stripe-provider.js";

interface FakeStripe extends StripeApi {
  calls: { method: string; input: unknown }[];
  subscriptions: Map<string, Stripe.Subscription>;
  reset(): void;
}

/** Stands in for the Stripe API in tests: records calls and serves subscriptions the test registers. */
export const fakeStripeApi: FakeStripe = {
  calls: [],
  subscriptions: new Map(),

  reset() {
    fakeStripeApi.calls = [];
    fakeStripeApi.subscriptions.clear();
  },

  async createCustomer(input) {
    fakeStripeApi.calls.push({ method: "createCustomer", input });
    return `cus_test_${input.workspaceId.replaceAll("-", "")}`;
  },
  async createCheckoutSession(input) {
    fakeStripeApi.calls.push({ method: "createCheckoutSession", input });
    return "https://checkout.stripe.com/c/pay/cs_test_fake";
  },
  async createPortalSession(input) {
    fakeStripeApi.calls.push({ method: "createPortalSession", input });
    return "https://billing.stripe.com/p/session/test_fake";
  },
  async retrieveSubscription(id) {
    fakeStripeApi.calls.push({ method: "retrieveSubscription", input: id });
    const sub = fakeStripeApi.subscriptions.get(id);
    if (!sub) throw new Error(`fake Stripe: no subscription ${id}`);
    return sub;
  },
  async cancelAtPeriodEnd(id) {
    fakeStripeApi.calls.push({ method: "cancelAtPeriodEnd", input: id });
    const sub = fakeStripeApi.subscriptions.get(id);
    if (!sub) throw new Error(`fake Stripe: no subscription ${id}`);
    const updated = { ...sub, cancel_at_period_end: true };
    fakeStripeApi.subscriptions.set(id, updated);
    return updated;
  },
};

const signer = new Stripe("sk_test_fs04_unit_tests_not_a_real_key");
const WEBHOOK_SECRET = "whsec_fs04_unit_tests_not_a_real_secret";

let seq = 0;
const nextId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(seq++).toString(36)}`;
const now = () => Math.floor(Date.now() / 1000);

export interface SubscriptionFixture {
  id?: string;
  customer: string;
  status?: Stripe.Subscription.Status;
  lookupKey?: string | null;
  periodEnd?: number;
  cancelAtPeriodEnd?: boolean;
  workspaceId?: string;
}

export function subscriptionObject(f: SubscriptionFixture): Stripe.Subscription {
  return {
    id: f.id ?? nextId("sub"),
    object: "subscription",
    customer: f.customer,
    status: f.status ?? "active",
    cancel_at_period_end: f.cancelAtPeriodEnd ?? false,
    cancel_at: null,
    metadata: f.workspaceId ? { workspaceId: f.workspaceId } : {},
    items: {
      object: "list",
      data: [
        {
          id: nextId("si"),
          object: "subscription_item",
          current_period_end: f.periodEnd ?? now() + 30 * 86400,
          price: { id: "price_test_pro", object: "price", lookup_key: f.lookupKey === undefined ? PRO_PRICE_LOOKUP_KEY : f.lookupKey },
        },
      ],
    },
  } as unknown as Stripe.Subscription;
}

export function invoiceObject(f: { customer: string; subscription: string; amount?: number }): Stripe.Invoice {
  return {
    id: nextId("in"),
    object: "invoice",
    customer: f.customer,
    amount_due: f.amount ?? 1200,
    amount_paid: 0,
    currency: "usd",
    attempt_count: 1,
    parent: { type: "subscription_details", subscription_details: { subscription: f.subscription, metadata: {} } },
  } as unknown as Stripe.Invoice;
}

export function checkoutSessionObject(f: { customer: string; subscription: string; workspaceId: string }) {
  return {
    id: nextId("cs"),
    object: "checkout.session",
    mode: "subscription",
    customer: f.customer,
    subscription: f.subscription,
    client_reference_id: f.workspaceId,
    metadata: { workspaceId: f.workspaceId },
  };
}

export function stripeEvent(type: string, object: unknown, opts: { id?: string; created?: number; livemode?: boolean } = {}) {
  return {
    id: opts.id ?? nextId("evt"),
    object: "event",
    type,
    created: opts.created ?? now(),
    livemode: opts.livemode ?? false,
    api_version: "2026-11-18.endive",
    data: { object },
  };
}

/** A Stripe-Signature header for `payload`, as Stripe would send it. */
export function signPayload(payload: string, opts: { secret?: string; timestamp?: number } = {}) {
  return signer.webhooks.generateTestHeaderString({
    payload,
    secret: opts.secret ?? WEBHOOK_SECRET,
    timestamp: opts.timestamp ?? now(),
  });
}
