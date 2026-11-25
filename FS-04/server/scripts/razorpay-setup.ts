/**
 * Creates (or finds) the Razorpay TEST-MODE Pro plan FS-04 billing needs: INR 999 per month,
 * tagged notes.app = "fs04", notes.plan = "pro". Safe to run again: an existing matching plan is
 * reused (Razorpay plans cannot be edited or deleted, so a price change creates a new plan).
 *
 *   npm run razorpay:setup
 *
 * Keys are read from RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET in FS-04/.env (or --env-file).
 * A key id that does not start with rzp_test_ is refused before any API call. Only the plan id
 * is printed.
 */
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import Razorpay from "razorpay";
import { BILLING_APP_TAG } from "../src/billing/plans.js";
import { RAZORPAY_PRO_PLAN } from "../src/billing/razorpay-config.js";
import { findProPlan } from "../src/billing/razorpay-plan.js";

const { values: args } = parseArgs({ options: { "env-file": { type: "string" } } });
config({ path: path.resolve(args["env-file"] ?? path.resolve(import.meta.dirname, "../../.env")), quiet: true, override: true });

const keyId = process.env.RAZORPAY_KEY_ID ?? "";
const keySecret = process.env.RAZORPAY_KEY_SECRET ?? "";
if (!keyId.startsWith("rzp_test_")) {
  console.error("Refusing to run: RAZORPAY_KEY_ID must be a Razorpay test-mode key id (rzp_test_...).");
  process.exit(1);
}
if (!keySecret) {
  console.error("Refusing to run: RAZORPAY_KEY_SECRET is not set.");
  process.exit(1);
}

const rzp = new Razorpay({ key_id: keyId, key_secret: keySecret });

const existing = await findProPlan(rzp);
if (existing) {
  console.log(`pro plan: ${existing} (already existed)`);
} else {
  const plan = await rzp.plans.create({
    period: RAZORPAY_PRO_PLAN.period,
    interval: RAZORPAY_PRO_PLAN.interval,
    item: {
      name: "FS-04 Pro",
      amount: RAZORPAY_PRO_PLAN.amountPaise,
      currency: RAZORPAY_PRO_PLAN.currency,
      description: "Unlimited projects and up to 50 members per workspace (test mode)",
    },
    notes: { app: BILLING_APP_TAG, plan: "pro" },
  });
  console.log(`pro plan: ${plan.id} (created, INR ${RAZORPAY_PRO_PLAN.amountPaise / 100}/month)`);
}
