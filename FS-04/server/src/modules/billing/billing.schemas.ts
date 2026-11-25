import { z } from "zod";

/** What Razorpay Checkout hands back to the page after a successful payment. */
export const confirmCheckoutSchema = z.object({
  paymentId: z.string().trim().regex(/^pay_[A-Za-z0-9]+$/, "Invalid payment id"),
  subscriptionId: z.string().trim().regex(/^sub_[A-Za-z0-9]+$/, "Invalid subscription id"),
  signature: z.string().trim().regex(/^[0-9a-f]{64}$/, "Invalid signature"),
});
export type ConfirmCheckoutInput = z.infer<typeof confirmCheckoutSchema>;
