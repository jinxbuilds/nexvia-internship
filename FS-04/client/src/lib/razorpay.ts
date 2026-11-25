import type { CheckoutStart, RazorpayPaymentResult } from "../api/types";

type RazorpayOptions = Extract<CheckoutStart, { kind: "razorpay" }>;

/** Outcome of the Razorpay Checkout window. */
export type RazorpayOutcome =
  | { status: "paid"; payment: RazorpayPaymentResult }
  | { status: "dismissed" }
  | { status: "failed"; reason: string };

interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", handler: (response: { error?: { description?: string } }) => void): void;
}
type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

const SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<RazorpayConstructor> | undefined;

/** Loads Razorpay's checkout.js once, on first use. */
function loadCheckout(): Promise<RazorpayConstructor> {
  const existing = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const ctor = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
      if (ctor) resolve(ctor);
      else reject(new Error("Razorpay Checkout did not load"));
    };
    script.onerror = () => {
      loading = undefined;
      reject(new Error("Could not load Razorpay Checkout. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Opens Razorpay Checkout for a subscription and resolves when the owner pays, closes the window,
 * or the payment fails. A module of its own so tests can mock it.
 */
export async function openRazorpayCheckout(options: RazorpayOptions): Promise<RazorpayOutcome> {
  const Razorpay = await loadCheckout();
  return new Promise((resolve) => {
    let failure: string | null = null;
    const checkout = new Razorpay({
      key: options.keyId,
      subscription_id: options.subscriptionId,
      name: options.name,
      description: options.description,
      prefill: options.prefill,
      theme: { color: "#4f46e5" },
      handler: (response: { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }) =>
        resolve({
          status: "paid",
          payment: {
            paymentId: response.razorpay_payment_id,
            subscriptionId: response.razorpay_subscription_id,
            signature: response.razorpay_signature,
          },
        }),
      modal: {
        // Razorpay keeps the window open after a failed attempt so the owner can retry; report the
        // last failure only once they close it.
        ondismiss: () => resolve(failure ? { status: "failed", reason: failure } : { status: "dismissed" }),
      },
    });
    checkout.on("payment.failed", (response) => {
      failure = response.error?.description ?? "The payment failed";
    });
    checkout.open();
  });
}
