import type Razorpay from "razorpay";
import { BILLING_APP_TAG } from "./plans.js";
import { RAZORPAY_PRO_PLAN } from "./razorpay-config.js";

/**
 * Finds the Pro plan created by `npm run razorpay:setup`: tagged in its notes and matching the
 * configured amount and period. No env access, so the setup script can use it too.
 */
export async function findProPlan(rzp: Razorpay): Promise<string | null> {
  for (let skip = 0; ; skip += 100) {
    const page = await rzp.plans.all({ count: 100, skip });
    for (const plan of page.items) {
      const notes = (plan.notes ?? {}) as Record<string, unknown>;
      if (
        notes.app === BILLING_APP_TAG &&
        notes.plan === "pro" &&
        Number(plan.item.amount) === RAZORPAY_PRO_PLAN.amountPaise &&
        plan.item.currency === RAZORPAY_PRO_PLAN.currency &&
        plan.period === RAZORPAY_PRO_PLAN.period &&
        plan.interval === RAZORPAY_PRO_PLAN.interval
      ) {
        return plan.id;
      }
    }
    if (page.items.length < 100) return null;
  }
}
