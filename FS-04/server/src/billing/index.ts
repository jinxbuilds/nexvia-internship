import { env } from "../config/env.js";
import type { BillingGateway } from "./provider.js";
import { createRazorpayProvider } from "./razorpay-provider.js";
import { createStripeProvider } from "./stripe-provider.js";

let active: BillingGateway | undefined;
let override: BillingGateway | undefined;

/** The payment provider selected by BILLING_PROVIDER (razorpay or stripe, both test mode only). */
export function billingProvider(): BillingGateway {
  if (override) return override;
  active ??= env.BILLING_PROVIDER === "stripe" ? createStripeProvider() : createRazorpayProvider();
  return active;
}

/** Test hook: use this provider (usually one built with a fake API). Pass nothing to restore. */
export function setBillingProvider(provider?: BillingGateway): void {
  override = provider;
}
