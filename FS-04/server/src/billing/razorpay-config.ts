/** The Pro plan as created in Razorpay by `npm run razorpay:setup` (amounts in paise). */
export const RAZORPAY_PRO_PLAN = {
  amountPaise: 99_900,
  currency: "INR",
  period: "monthly",
  interval: 1,
} as const;

/** Billing cycles a Razorpay subscription is created for (Razorpay requires a fixed count): 10 years of months. */
export const RAZORPAY_TOTAL_COUNT = 120;

/** Razorpay webhook events billing applies (tick exactly these when creating the dashboard webhook). */
export const HANDLED_RAZORPAY_EVENTS = [
  "subscription.activated",
  "subscription.charged",
  "subscription.pending",
  "subscription.halted",
  "subscription.cancelled",
  "subscription.completed",
  "payment.failed",
] as const;
