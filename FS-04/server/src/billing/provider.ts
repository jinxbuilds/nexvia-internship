import type { BillingProvider as ProviderName, Plan, SubscriptionStatus } from "../generated/prisma/client.js";

/** What the client needs to take the owner to the provider's payment page. */
export type CheckoutStart =
  | { kind: "redirect"; url: string }
  | {
      kind: "razorpay";
      /** Publishable test-mode key id (rzp_test_...), meant for the browser. */
      keyId: string;
      subscriptionId: string;
      name: string;
      description: string;
      prefill: { name: string; email: string };
    };

/** A provider subscription translated into our fields. */
export interface SubscriptionSnapshot {
  plan: Plan;
  status: SubscriptionStatus;
  providerSubscriptionId: string;
  currentPeriodEnd: Date | null;
  /** undefined = the provider does not report it; keep the stored value. */
  cancelAtPeriodEnd?: boolean;
}

/** The workspace's stored billing row, as providers see it. */
export interface StoredSubscription {
  plan: Plan;
  status: SubscriptionStatus;
  provider: ProviderName;
  providerCustomerId: string | null;
  providerSubscriptionId: string | null;
}

/** A change a provider webhook reports, in provider-neutral form. */
export type BillingEvent =
  | {
      kind: "subscription";
      occurredAt: Date;
      customerId: string | null;
      /** The id, or a loader for events that reference the subscription only indirectly (an invoice). */
      subscriptionId: string | (() => Promise<string | null>);
      /** workspaceId the provider object carries in its metadata/notes, if any. */
      workspaceHint: string | null;
      /** The state, or a loader for events that do not carry it (it receives the subscription id). */
      snapshot: SubscriptionSnapshot | ((subscriptionId: string) => Promise<SubscriptionSnapshot>);
    }
  | {
      kind: "payment";
      outcome: "failed" | "succeeded";
      occurredAt: Date;
      customerId: string | null;
      subscriptionId: string | null | (() => Promise<string | null>);
      workspaceHint: string | null;
      /**
       * Whether the payment outcome itself moves the subscription status (Stripe invoices). Razorpay
       * reports status changes through subscription.* events, so its payment events only record.
       */
      updatesStatus: boolean;
      details: Record<string, unknown>;
    };

export interface VerifiedWebhook {
  eventId: string;
  type: string;
  /** Empty when the event type is not one billing handles. */
  events: BillingEvent[];
}

/** Thrown when a webhook's signature does not verify; answered with 400. */
export class WebhookSignatureError extends Error {}
/** Thrown when a checkout payment signature does not verify; answered with 400. */
export class PaymentSignatureError extends Error {}

export interface CheckoutInput {
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  owner: { name: string; email: string };
  existing: StoredSubscription | null;
  /** Where hosted-page providers return the owner. */
  returnUrls: { success: string; cancel: string } | null;
}

/** One payment provider. All of them run in test mode only (enforced by env validation). */
export interface BillingGateway {
  readonly name: ProviderName;
  isConfigured(): boolean;
  /** Prepares checkout; returns ids to store on the workspace's billing row. */
  startCheckout(input: CheckoutInput): Promise<{
    start: CheckoutStart;
    customerId: string | null;
    subscriptionId: string | null;
  }>;
  /** Providers whose checkout returns a signed payment (Razorpay): throws PaymentSignatureError if it does not verify. */
  verifyCheckoutPayment?(input: { paymentId: string; subscriptionId: string; signature: string }): void;
  fetchSubscription(subscriptionId: string): Promise<SubscriptionSnapshot>;
  /** Schedules cancellation at the end of the current billing period. */
  cancelAtPeriodEnd(subscriptionId: string): Promise<SubscriptionSnapshot>;
  /** Hosted customer portal, if the provider has one (Stripe). */
  createPortalSession?(input: { customerId: string; returnUrl: string }): Promise<string>;
  /** Verifies the signature over the raw body and translates the event. */
  verifyWebhook(rawBody: Buffer, header: (name: string) => string | undefined): Promise<VerifiedWebhook>;
}
