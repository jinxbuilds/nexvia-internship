import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";
import { env } from "../../config/env.js";
import { serviceUnavailable } from "../../lib/errors.js";

/** Every Razorpay object FS-03 creates carries notes.app = this value (the account is shared with FS-04). */
export const PAYMENT_APP_TAG = "fs03";

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
}

/** The one Razorpay API call payments make. Tests pass a fake; signatures are always real. */
export interface RazorpayOrdersApi {
  createOrder(input: { amount: number; currency: string; receipt: string; notes: Record<string, string> }): Promise<RazorpayOrder>;
}

let client: Razorpay | undefined;

function razorpayClient(): Razorpay {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw serviceUnavailable("Payments are not configured on this server", "PAYMENTS_NOT_CONFIGURED");
  }
  client ??= new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
  return client;
}

const realApi: RazorpayOrdersApi = {
  async createOrder(input) {
    const order = await razorpayClient().orders.create(input);
    return { id: order.id, amount: Number(order.amount), currency: order.currency };
  },
};

let override: RazorpayOrdersApi | undefined;
export const ordersApi = (): RazorpayOrdersApi => override ?? realApi;
/** Test hook: use this API instead of calling Razorpay. Pass nothing to restore. */
export function setOrdersApi(api?: RazorpayOrdersApi): void {
  override = api;
}

export const paymentsConfigured = () => Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);

/** Constant-time comparison of two hex HMAC digests. */
function hexDigestsMatch(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const received = Buffer.from(receivedHex, "hex");
  return received.length === expected.length && received.length > 0 && timingSafeEqual(expected, received);
}

/** Razorpay's documented signature of a Checkout result: HMAC-SHA256 of `order_id|payment_id` with the key secret. */
export function checkoutSignature(orderId: string, paymentId: string, keySecret: string): string {
  return createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
}

export function webhookSignature(rawBody: Buffer | string, webhookSecret: string): string {
  return createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
}

export function checkoutSignatureValid(orderId: string, paymentId: string, signature: string): boolean {
  if (!env.RAZORPAY_KEY_SECRET) throw serviceUnavailable("Payments are not configured on this server", "PAYMENTS_NOT_CONFIGURED");
  return hexDigestsMatch(checkoutSignature(orderId, paymentId, env.RAZORPAY_KEY_SECRET), signature);
}

export function webhookSignatureValid(rawBody: Buffer, signature: string): boolean {
  if (!env.RAZORPAY_WEBHOOK_SECRET) throw serviceUnavailable("Payments are not configured on this server", "PAYMENTS_NOT_CONFIGURED");
  return hexDigestsMatch(webhookSignature(rawBody, env.RAZORPAY_WEBHOOK_SECRET), signature);
}
