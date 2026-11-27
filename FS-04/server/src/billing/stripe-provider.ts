import Stripe from "stripe";
import { env } from "../config/env.js";
import { badRequest, serviceUnavailable } from "../lib/errors.js";
import { BILLING_APP_TAG, PRO_PRICE_LOOKUP_KEY } from "./plans.js";
import {
  WebhookSignatureError,
  type BillingEvent,
  type BillingGateway,
  type SubscriptionSnapshot,
} from "./provider.js";
import { HANDLED_STRIPE_EVENTS, STRIPE_API_VERSION } from "./stripe-config.js";
import type { SubscriptionStatus } from "../generated/prisma/client.js";

/** The Stripe API calls billing makes. Tests pass a fake; everything else (signatures, mapping) is real. */
export interface StripeApi {
  createCustomer(input: { workspaceId: string; workspaceName: string; email: string }): Promise<string>;
  createCheckoutSession(input: { customerId: string; workspaceId: string; successUrl: string; cancelUrl: string }): Promise<string>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<string>;
  retrieveSubscription(subscriptionId: string): Promise<Stripe.Subscription>;
  cancelAtPeriodEnd(subscriptionId: string): Promise<Stripe.Subscription>;
}

let client: Stripe | undefined;

/** The Stripe client (test mode only: env validation refuses anything but an sk_test_ key). */
function stripeClient(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw serviceUnavailable("Stripe billing is not configured on this server", "BILLING_NOT_CONFIGURED");
  }
  client ??= new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2 });
  return client;
}

let proPriceId: string | undefined;
let portalConfigurationId: string | undefined;

async function resolveProPrice(stripe: Stripe): Promise<string> {
  if (proPriceId) return proPriceId;
  const price = (await stripe.prices.list({ lookup_keys: [PRO_PRICE_LOOKUP_KEY], active: true, limit: 1 })).data[0];
  if (!price) throw serviceUnavailable("The Pro price is missing; run npm run stripe:setup", "BILLING_NOT_CONFIGURED");
  proPriceId = price.id;
  return price.id;
}

async function resolvePortalConfiguration(stripe: Stripe): Promise<string> {
  if (portalConfigurationId) return portalConfigurationId;
  for await (const config of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
    if (config.metadata?.app === BILLING_APP_TAG) {
      portalConfigurationId = config.id;
      return config.id;
    }
  }
  throw serviceUnavailable("The Customer Portal is not configured; run npm run stripe:setup", "BILLING_NOT_CONFIGURED");
}

export const realStripeApi: StripeApi = {
  async createCustomer({ workspaceId, workspaceName, email }) {
    const customer = await stripeClient().customers.create(
      { name: workspaceName, email, metadata: { workspaceId, app: BILLING_APP_TAG } },
      // Two owners clicking "Upgrade" at once get the same customer.
      { idempotencyKey: `${BILLING_APP_TAG}-customer-${workspaceId}` },
    );
    return customer.id;
  },
  async createCheckoutSession({ customerId, workspaceId, successUrl, cancelUrl }) {
    const stripe = stripeClient();
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: await resolveProPrice(stripe), quantity: 1 }],
      client_reference_id: workspaceId,
      metadata: { workspaceId, app: BILLING_APP_TAG },
      subscription_data: { metadata: { workspaceId, app: BILLING_APP_TAG } },
      success_url: successUrl,
      cancel_url: cancelUrl,
    });
    if (!session.url) throw new Error("Stripe returned a Checkout Session without a URL");
    return session.url;
  },
  async createPortalSession({ customerId, returnUrl }) {
    const stripe = stripeClient();
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      configuration: await resolvePortalConfiguration(stripe),
      return_url: returnUrl,
    });
    return session.url;
  },
  async retrieveSubscription(subscriptionId) {
    return stripeClient().subscriptions.retrieve(subscriptionId);
  },
  async cancelAtPeriodEnd(subscriptionId) {
    return stripeClient().subscriptions.update(subscriptionId, { cancel_at_period_end: true });
  },
};

const STATUSES: ReadonlySet<string> = new Set<SubscriptionStatus>([
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
]);

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

export function stripeSnapshot(sub: Stripe.Subscription): SubscriptionSnapshot {
  if (!STATUSES.has(sub.status)) throw new Error(`Unknown Stripe subscription status ${sub.status}`);
  const items = sub.items.data;
  // Since API version 2025-03-31 the billing period lives on each subscription item.
  const periodEnds = items.map((item) => item.current_period_end).filter((v): v is number => typeof v === "number");
  return {
    plan: items.some((item) => item.price.lookup_key === PRO_PRICE_LOOKUP_KEY) ? "PRO" : "FREE",
    status: sub.status as SubscriptionStatus,
    providerSubscriptionId: sub.id,
    currentPeriodEnd: periodEnds.length ? new Date(Math.max(...periodEnds) * 1000) : null,
    // The Customer Portal may cancel by setting cancel_at instead of cancel_at_period_end.
    cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at !== null,
  };
}

function translate(event: Stripe.Event, api: StripeApi): BillingEvent[] {
  const occurredAt = new Date(event.created * 1000);
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const subscriptionId = idOf(session.subscription);
      if (session.mode !== "subscription" || !subscriptionId) return [];
      return [
        {
          kind: "subscription",
          occurredAt,
          customerId: idOf(session.customer),
          subscriptionId,
          workspaceHint: session.client_reference_id ?? session.metadata?.workspaceId ?? null,
          // The session does not carry the subscription's state.
          snapshot: async () => stripeSnapshot(await api.retrieveSubscription(subscriptionId)),
        },
      ];
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const sub = event.data.object;
      const snapshot = stripeSnapshot(sub);
      // A deleted subscription is over, whatever plan it was for.
      if (event.type === "customer.subscription.deleted") {
        Object.assign(snapshot, { plan: "FREE", status: "canceled", cancelAtPeriodEnd: false });
      }
      return [
        {
          kind: "subscription",
          occurredAt,
          customerId: idOf(sub.customer),
          subscriptionId: sub.id,
          workspaceHint: sub.metadata?.workspaceId ?? null,
          snapshot,
        },
      ];
    }
    case "invoice.payment_failed":
    case "invoice.paid": {
      const invoice = event.data.object;
      return [
        {
          kind: "payment",
          outcome: event.type === "invoice.paid" ? "succeeded" : "failed",
          occurredAt,
          customerId: idOf(invoice.customer),
          subscriptionId: idOf(invoice.parent?.subscription_details?.subscription),
          workspaceHint: invoice.parent?.subscription_details?.metadata?.workspaceId ?? null,
          updatesStatus: true,
          details: {
            invoiceId: invoice.id,
            amountDue: invoice.amount_due,
            amountPaid: invoice.amount_paid,
            currency: invoice.currency,
            attemptCount: invoice.attempt_count,
          },
        },
      ];
    }
    default:
      return [];
  }
}

export function createStripeProvider(api: StripeApi = realStripeApi): BillingGateway {
  return {
    name: "STRIPE",

    isConfigured: () => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.APP_BASE_URL),

    async startCheckout({ workspaceId, workspaceName, owner, existing, returnUrls }) {
      if (!returnUrls) throw serviceUnavailable("APP_BASE_URL is not configured", "BILLING_NOT_CONFIGURED");
      const customerId =
        existing?.provider === "STRIPE" && existing.providerCustomerId
          ? existing.providerCustomerId
          : await api.createCustomer({ workspaceId, workspaceName, email: owner.email });
      const url = await api.createCheckoutSession({
        customerId,
        workspaceId,
        successUrl: returnUrls.success,
        cancelUrl: returnUrls.cancel,
      });
      return { start: { kind: "redirect", url }, customerId, subscriptionId: existing?.providerSubscriptionId ?? null };
    },

    async fetchSubscription(subscriptionId) {
      return stripeSnapshot(await api.retrieveSubscription(subscriptionId));
    },

    async cancelAtPeriodEnd(subscriptionId) {
      return stripeSnapshot(await api.cancelAtPeriodEnd(subscriptionId));
    },

    createPortalSession: (input) => api.createPortalSession(input),

    async verifyWebhook(rawBody, header) {
      const signature = header("stripe-signature");
      if (!signature) throw new WebhookSignatureError("Missing Stripe-Signature header");
      if (!env.STRIPE_WEBHOOK_SECRET) {
        throw serviceUnavailable("Stripe billing is not configured on this server", "BILLING_NOT_CONFIGURED");
      }
      let event: Stripe.Event;
      try {
        // Verifies the HMAC and that the timestamp is within 5 minutes (replay protection).
        event = stripeClient().webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
      } catch (err) {
        if (err instanceof Stripe.errors.StripeSignatureVerificationError) {
          throw new WebhookSignatureError("Invalid Stripe signature");
        }
        throw err;
      }
      if (event.livemode) throw badRequest("Live-mode events are not accepted");
      const handled = (HANDLED_STRIPE_EVENTS as readonly string[]).includes(event.type);
      return { eventId: event.id, type: event.type, events: handled ? translate(event, api) : [] };
    },
  };
}
