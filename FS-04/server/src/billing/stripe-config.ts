/** Pinned so a Stripe account default upgrade cannot change payload shapes under us. */
export const STRIPE_API_VERSION = "2026-11-18.endive";

/** Stripe events the billing webhook applies (also the events the production endpoint subscribes to). */
export const HANDLED_STRIPE_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
  "invoice.paid",
] as const;
