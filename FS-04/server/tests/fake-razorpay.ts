import type { RazorpayApi, RazorpaySubscriptionEntity } from "../src/billing/razorpay-provider.js";
import { razorpayPaymentSignature, razorpayWebhookSignature } from "../src/billing/razorpay-provider.js";

/** Same values as vitest.config.ts; not real credentials. */
export const TEST_KEY_SECRET = "fs04_unit_tests_not_a_real_key_secret";
export const TEST_WEBHOOK_SECRET = "fs04_unit_tests_not_a_real_webhook_secret";

let seq = 0;
const nextId = (prefix: string) => `${prefix}_T${Date.now().toString(36)}${(seq++).toString(36)}`;
const now = () => Math.floor(Date.now() / 1000);

interface FakeRazorpay extends RazorpayApi {
  calls: { method: string; input: unknown }[];
  subscriptions: Map<string, RazorpaySubscriptionEntity>;
  invoices: Map<string, string>;
  reset(): void;
}

/** Stands in for the Razorpay API in tests: keeps subscriptions in memory and records calls. */
export const fakeRazorpayApi: FakeRazorpay = {
  calls: [],
  subscriptions: new Map(),
  invoices: new Map(),

  reset() {
    fakeRazorpayApi.calls = [];
    fakeRazorpayApi.subscriptions.clear();
    fakeRazorpayApi.invoices.clear();
  },

  async createSubscription(input) {
    fakeRazorpayApi.calls.push({ method: "createSubscription", input });
    const sub = subscriptionEntity({ status: "created", workspaceId: input.workspaceId });
    fakeRazorpayApi.subscriptions.set(sub.id, sub);
    return sub;
  },
  async fetchSubscription(id) {
    fakeRazorpayApi.calls.push({ method: "fetchSubscription", input: id });
    const sub = fakeRazorpayApi.subscriptions.get(id);
    if (!sub) throw new Error(`fake Razorpay: no subscription ${id}`);
    return sub;
  },
  async cancelAtCycleEnd(id) {
    fakeRazorpayApi.calls.push({ method: "cancelAtCycleEnd", input: id });
    const sub = fakeRazorpayApi.subscriptions.get(id);
    if (!sub) throw new Error(`fake Razorpay: no subscription ${id}`);
    return sub; // Razorpay keeps the subscription active until the cycle ends.
  },
  async invoiceSubscriptionId(invoiceId) {
    fakeRazorpayApi.calls.push({ method: "invoiceSubscriptionId", input: invoiceId });
    return fakeRazorpayApi.invoices.get(invoiceId) ?? null;
  },
};

export function subscriptionEntity(f: {
  id?: string;
  status?: string;
  workspaceId?: string;
  currentEnd?: number;
  plan?: "pro" | null;
}): RazorpaySubscriptionEntity {
  return {
    id: f.id ?? nextId("sub"),
    plan_id: "plan_TestPro",
    status: f.status ?? "active",
    current_end: f.currentEnd ?? now() + 30 * 86400,
    notes: { app: "fs04", ...(f.plan === null ? {} : { plan: f.plan ?? "pro" }), ...(f.workspaceId ? { workspaceId: f.workspaceId } : {}) },
  };
}

export function paymentEntity(f: { subscriptionId?: string; invoiceId?: string | null; amount?: number } = {}): {
  id: string;
  entity: string;
  amount: number;
  currency: string;
  status: string;
  invoice_id: string | null;
  subscription_id?: string;
  error_code: string | null;
  error_description: string | null;
  notes: Record<string, unknown>;
} {
  return {
    id: nextId("pay"),
    entity: "payment",
    amount: f.amount ?? 99_900,
    currency: "INR",
    status: "captured",
    invoice_id: f.invoiceId ?? null,
    ...(f.subscriptionId ? { subscription_id: f.subscriptionId } : {}),
    error_code: null,
    error_description: null,
    notes: {},
  };
}

/** A Razorpay webhook body (`created_at` in seconds). */
export function razorpayEvent(
  event: string,
  payload: { subscription?: RazorpaySubscriptionEntity; payment?: ReturnType<typeof paymentEntity> },
  createdAt = now(),
) {
  return {
    entity: "event",
    account_id: "acc_Test",
    event,
    contains: Object.keys(payload),
    payload: Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, { entity: v }])),
    created_at: createdAt,
  };
}

export const newEventId = () => nextId("evt");

export const signWebhook = (payload: string, secret = TEST_WEBHOOK_SECRET) => razorpayWebhookSignature(payload, secret);

/** What Razorpay Checkout returns to the page after paying for `subscriptionId`. */
export function checkoutResponse(subscriptionId: string, secret = TEST_KEY_SECRET) {
  const paymentId = nextId("pay");
  return { paymentId, subscriptionId, signature: razorpayPaymentSignature(paymentId, subscriptionId, secret) };
}
