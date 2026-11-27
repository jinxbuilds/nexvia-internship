import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { env } from "../config/env.js";
import type { SubscriptionStatus } from "../generated/prisma/client.js";
import { badRequest, serviceUnavailable } from "../lib/errors.js";
import { BILLING_APP_TAG, PLANS } from "./plans.js";
import {
  PaymentSignatureError,
  WebhookSignatureError,
  type BillingEvent,
  type BillingGateway,
  type SubscriptionSnapshot,
} from "./provider.js";
import { HANDLED_RAZORPAY_EVENTS, RAZORPAY_TOTAL_COUNT } from "./razorpay-config.js";
import { findProPlan } from "./razorpay-plan.js";

/** The fields of a Razorpay subscription billing reads. */
export interface RazorpaySubscriptionEntity {
  id: string;
  plan_id: string;
  status: string;
  current_end?: number | null;
  ended_at?: number | null;
  notes?: unknown;
}

/** The Razorpay API calls billing makes. Tests pass a fake; signatures and mapping are always real. */
export interface RazorpayApi {
  createSubscription(input: { workspaceId: string }): Promise<RazorpaySubscriptionEntity>;
  fetchSubscription(subscriptionId: string): Promise<RazorpaySubscriptionEntity>;
  cancelAtCycleEnd(subscriptionId: string): Promise<RazorpaySubscriptionEntity>;
  /** Subscription id of an invoice (payment.failed events reference the invoice, not the subscription). */
  invoiceSubscriptionId(invoiceId: string): Promise<string | null>;
}

let client: Razorpay | undefined;

/** The Razorpay client (test mode only: env validation refuses key ids not starting with rzp_test_). */
function razorpayClient(): Razorpay {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw serviceUnavailable("Razorpay billing is not configured on this server", "BILLING_NOT_CONFIGURED");
  }
  client ??= new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
  return client;
}

let proPlanId: string | undefined;

async function resolveProPlan(): Promise<string> {
  if (proPlanId) return proPlanId;
  const id = await findProPlan(razorpayClient());
  if (!id) throw serviceUnavailable("The Pro plan is missing; run npm run razorpay:setup", "BILLING_NOT_CONFIGURED");
  proPlanId = id;
  return id;
}

export const realRazorpayApi: RazorpayApi = {
  async createSubscription({ workspaceId }) {
    return razorpayClient().subscriptions.create({
      plan_id: await resolveProPlan(),
      total_count: RAZORPAY_TOTAL_COUNT,
      quantity: 1,
      // Checkout collects the payment; no Razorpay emails or SMS to the owner.
      customer_notify: 0,
      notes: { workspaceId, app: BILLING_APP_TAG, plan: "pro" },
    });
  },
  async fetchSubscription(subscriptionId) {
    return razorpayClient().subscriptions.fetch(subscriptionId);
  },
  async cancelAtCycleEnd(subscriptionId) {
    return razorpayClient().subscriptions.cancel(subscriptionId, true);
  },
  async invoiceSubscriptionId(invoiceId) {
    // Subscription invoices carry subscription_id, which the SDK's invoice type omits.
    const invoice = (await razorpayClient().invoices.fetch(invoiceId)) as { subscription_id?: string | null };
    return invoice.subscription_id ?? null;
  },
};

/** Razorpay statuses mapped onto ours. `pending` keeps Pro while Razorpay retries the charge. */
const STATUS_MAP: Record<string, SubscriptionStatus> = {
  created: "incomplete",
  authenticated: "incomplete",
  active: "active",
  pending: "past_due",
  halted: "unpaid",
  cancelled: "canceled",
  completed: "canceled",
  expired: "incomplete_expired",
  paused: "paused",
};

function notesOf(entity: { notes?: unknown }): Record<string, unknown> {
  const notes = entity.notes;
  return notes && typeof notes === "object" && !Array.isArray(notes) ? (notes as Record<string, unknown>) : {};
}

export function razorpaySnapshot(sub: RazorpaySubscriptionEntity): SubscriptionSnapshot {
  const status = STATUS_MAP[sub.status];
  if (!status) throw new Error(`Unknown Razorpay subscription status ${sub.status}`);
  const ended = sub.status === "cancelled" || sub.status === "completed" || sub.status === "expired";
  return {
    // Only subscriptions this app creates exist on the account's FS-04 plan; they carry notes.plan = "pro".
    plan: notesOf(sub).plan === "pro" ? "PRO" : "FREE",
    status,
    providerSubscriptionId: sub.id,
    currentPeriodEnd: sub.current_end ? new Date(sub.current_end * 1000) : null,
    // Razorpay does not report a scheduled cancellation on the subscription; the app records it
    // when the owner schedules one, and clears it once the subscription has ended.
    cancelAtPeriodEnd: ended ? false : undefined,
  };
}

/** Constant-time comparison of two hex HMAC digests. */
function hexDigestsMatch(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const received = Buffer.from(receivedHex, "hex");
  return received.length === expected.length && received.length > 0 && timingSafeEqual(expected, received);
}

export function razorpayPaymentSignature(paymentId: string, subscriptionId: string, keySecret: string): string {
  // Razorpay's documented order for subscriptions: payment id, then subscription id.
  return createHmac("sha256", keySecret).update(`${paymentId}|${subscriptionId}`).digest("hex");
}

export function razorpayWebhookSignature(rawBody: Buffer | string, webhookSecret: string): string {
  return createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
}

interface RazorpayWebhookBody {
  event?: string;
  created_at?: number;
  payload?: {
    subscription?: { entity?: RazorpaySubscriptionEntity };
    payment?: {
      entity?: {
        id: string;
        amount: number;
        currency: string;
        invoice_id?: string | null;
        subscription_id?: string | null;
        error_code?: string | null;
        error_description?: string | null;
        notes?: unknown;
      };
    };
  };
}

/**
 * The workspaceId a subscription carries in its notes, trusted only on subscriptions this app
 * created (notes.app = "fs04"). The Razorpay account is shared with FS-03, whose objects reach
 * this webhook too.
 */
function workspaceHintOf(sub: RazorpaySubscriptionEntity): string | null {
  const notes = notesOf(sub);
  return notes.app === BILLING_APP_TAG && typeof notes.workspaceId === "string" ? notes.workspaceId : null;
}

function translate(body: RazorpayWebhookBody, api: RazorpayApi): BillingEvent[] {
  const occurredAt = new Date((body.created_at ?? Math.floor(Date.now() / 1000)) * 1000);
  const sub = body.payload?.subscription?.entity;
  const payment = body.payload?.payment?.entity;
  const events: BillingEvent[] = [];

  if (body.event?.startsWith("subscription.") && sub) {
    const hint = workspaceHintOf(sub);
    events.push({
      kind: "subscription",
      occurredAt,
      customerId: null,
      subscriptionId: sub.id,
      workspaceHint: hint,
      snapshot: razorpaySnapshot(sub),
    });
    if (body.event === "subscription.charged" && payment) {
      events.push({
        kind: "payment",
        outcome: "succeeded",
        occurredAt,
        customerId: null,
        subscriptionId: sub.id,
        workspaceHint: hint,
        updatesStatus: false,
        details: { paymentId: payment.id, amount: payment.amount, currency: payment.currency, invoiceId: payment.invoice_id ?? null },
      });
    }
  }

  // A payment belongs to FS-04 only through one of its subscriptions (directly or via the
  // subscription's invoice). Payment notes are never trusted: other apps on the shared account
  // (FS-03 course orders) send payments with their own notes and no FS-04 subscription.
  if (body.event === "payment.failed" && payment) {
    const invoiceId = payment.invoice_id ?? null;
    const subscriptionId = payment.subscription_id ?? (invoiceId ? () => api.invoiceSubscriptionId(invoiceId) : null);
    if (subscriptionId) {
      // A failed payment does not by itself say what happened to the subscription (Razorpay also
      // refuses one-off charges, e.g. "Mandate debit not as per frequency"), so re-read the
      // subscription from Razorpay instead of guessing its status.
      events.push({
        kind: "subscription",
        occurredAt,
        customerId: null,
        subscriptionId,
        workspaceHint: null,
        snapshot: async (id) => razorpaySnapshot(await api.fetchSubscription(id)),
      });
    }
    events.push({
      kind: "payment",
      outcome: "failed",
      occurredAt,
      customerId: null,
      subscriptionId,
      workspaceHint: null,
      updatesStatus: false,
      details: {
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        invoiceId,
        errorCode: payment.error_code ?? null,
        errorDescription: payment.error_description ?? null,
      },
    });
  }
  return events;
}

export function createRazorpayProvider(api: RazorpayApi = realRazorpayApi): BillingGateway {
  return {
    name: "RAZORPAY",

    isConfigured: () => Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET),

    async startCheckout({ workspaceId, workspaceName, owner, existing }) {
      if (!env.RAZORPAY_KEY_ID) {
        throw serviceUnavailable("Razorpay billing is not configured on this server", "BILLING_NOT_CONFIGURED");
      }
      // Reuse the workspace's unpaid subscription (an abandoned checkout) instead of piling up new ones.
      let subscriptionId: string | null = null;
      if (existing?.provider === "RAZORPAY" && existing.providerSubscriptionId && existing.status === "incomplete") {
        const current = await api.fetchSubscription(existing.providerSubscriptionId);
        if (current.status === "created") subscriptionId = current.id;
      }
      subscriptionId ??= (await api.createSubscription({ workspaceId })).id;
      return {
        start: {
          kind: "razorpay",
          keyId: env.RAZORPAY_KEY_ID,
          subscriptionId,
          name: "FS-04",
          description: `${PLANS.PRO.name} plan for ${workspaceName} (test mode)`,
          prefill: owner,
        },
        customerId: null,
        subscriptionId,
      };
    },

    verifyCheckoutPayment({ paymentId, subscriptionId, signature }) {
      if (!env.RAZORPAY_KEY_SECRET) {
        throw serviceUnavailable("Razorpay billing is not configured on this server", "BILLING_NOT_CONFIGURED");
      }
      const expected = razorpayPaymentSignature(paymentId, subscriptionId, env.RAZORPAY_KEY_SECRET);
      if (!hexDigestsMatch(expected, signature)) throw new PaymentSignatureError("Invalid Razorpay payment signature");
    },

    async fetchSubscription(subscriptionId) {
      return razorpaySnapshot(await api.fetchSubscription(subscriptionId));
    },

    async cancelAtPeriodEnd(subscriptionId) {
      const sub = await api.cancelAtCycleEnd(subscriptionId);
      const snapshot = razorpaySnapshot(sub);
      return { ...snapshot, cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd ?? true };
    },

    async verifyWebhook(rawBody, header) {
      const signature = header("x-razorpay-signature");
      const eventId = header("x-razorpay-event-id");
      if (!signature) throw new WebhookSignatureError("Missing X-Razorpay-Signature header");
      if (!env.RAZORPAY_WEBHOOK_SECRET) {
        throw serviceUnavailable("Razorpay billing is not configured on this server", "BILLING_NOT_CONFIGURED");
      }
      if (!hexDigestsMatch(razorpayWebhookSignature(rawBody, env.RAZORPAY_WEBHOOK_SECRET), signature)) {
        throw new WebhookSignatureError("Invalid Razorpay webhook signature");
      }
      // Razorpay sends a unique id per event in this header; it is what makes redeliveries recognisable.
      if (!eventId) throw badRequest("Missing X-Razorpay-Event-Id header");
      const body = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookBody;
      const type = body.event ?? "unknown";
      const handled = (HANDLED_RAZORPAY_EVENTS as readonly string[]).includes(type);
      return { eventId, type, events: handled ? translate(body, api) : [] };
    },
  };
}
