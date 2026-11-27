import type { CheckoutStart, RazorpayPaymentResult } from "../api/types";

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
 * Opens Razorpay Checkout for an order and resolves when the student pays, closes the window, or
 * the payment fails. A module of its own so tests can mock it.
 */
export async function openRazorpayCheckout(order: CheckoutStart): Promise<RazorpayOutcome> {
  const Razorpay = await loadCheckout();
  return new Promise((resolve) => {
    let failure: string | null = null;
    const checkout = new Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: order.name,
      description: order.description,
      prefill: order.prefill,
      theme: { color: "#4f46e5" },
      handler: (response: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) =>
        resolve({
          status: "paid",
          payment: {
            paymentId: response.razorpay_payment_id,
            orderId: response.razorpay_order_id,
            signature: response.razorpay_signature,
          },
        }),
      modal: {
        // Razorpay keeps the window open after a failed attempt so the student can retry; report the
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
