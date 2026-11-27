/**
 * Creates (or finds) the Stripe TEST-MODE objects FS-04 billing needs. Safe to run again:
 * every object is looked up first and only created or updated when missing or different.
 *
 *   npm run stripe:setup
 *       Pro product, its $12/month price (lookup key fs04_pro_monthly) and the Customer
 *       Portal configuration.
 *
 *   npm run stripe:setup -- --webhook-url https://<api host>/api/billing/webhook --secret-file ../.env.production.local
 *       Also registers a webhook endpoint for the handled events. Its signing secret is shown by
 *       Stripe only once, so it is written straight into --secret-file as STRIPE_WEBHOOK_SECRET
 *       and never printed.
 *
 * The key is read from STRIPE_SECRET_KEY (FS-04/.env, or --env-file). Anything but an
 * sk_test_ key is refused before any API call. Only object ids are printed.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import Stripe from "stripe";
import { BILLING_APP_TAG as STRIPE_APP_TAG, PLANS, PRO_PRICE_LOOKUP_KEY } from "../src/billing/plans.js";
import { HANDLED_STRIPE_EVENTS, STRIPE_API_VERSION } from "../src/billing/stripe-config.js";

const { values: args } = parseArgs({
  options: {
    "env-file": { type: "string" },
    "webhook-url": { type: "string" },
    "secret-file": { type: "string" },
  },
});

config({ path: path.resolve(args["env-file"] ?? path.resolve(import.meta.dirname, "../../.env")), quiet: true, override: true });

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!key.startsWith("sk_test_")) {
  console.error("Refusing to run: STRIPE_SECRET_KEY must be a Stripe test-mode secret key (sk_test_...).");
  process.exit(1);
}
const stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });

const PRO_AMOUNT_CENTS = PLANS.PRO.prices.STRIPE.amount * 100;

async function ensureProduct(): Promise<Stripe.Product> {
  for await (const product of stripe.products.list({ limit: 100 })) {
    if (product.metadata.app === STRIPE_APP_TAG && product.metadata.plan === "pro") {
      if (!product.active) return stripe.products.update(product.id, { active: true });
      return product;
    }
  }
  return stripe.products.create({
    name: "FS-04 Pro",
    description: "Unlimited projects and up to 50 members per workspace (test mode).",
    metadata: { app: STRIPE_APP_TAG, plan: "pro" },
  });
}

async function ensurePrice(product: Stripe.Product): Promise<Stripe.Price> {
  const existing = (await stripe.prices.list({ lookup_keys: [PRO_PRICE_LOOKUP_KEY], limit: 1 })).data[0];
  const matches =
    existing &&
    existing.active &&
    existing.unit_amount === PRO_AMOUNT_CENTS &&
    existing.currency === "usd" &&
    existing.recurring?.interval === "month" &&
    (typeof existing.product === "string" ? existing.product : existing.product.id) === product.id;
  if (existing && matches) return existing;
  // Prices are immutable: create a new one and move the lookup key over to it.
  return stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: PRO_AMOUNT_CENTS,
    recurring: { interval: "month" },
    lookup_key: PRO_PRICE_LOOKUP_KEY,
    transfer_lookup_key: Boolean(existing),
    metadata: { app: STRIPE_APP_TAG },
  });
}

const portalSettings = {
  business_profile: { headline: "FS-04 workspace billing (Stripe test mode)" },
  features: {
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    customer_update: { enabled: false },
    subscription_update: { enabled: false },
    subscription_cancel: {
      enabled: true,
      mode: "at_period_end",
    },
  },
  metadata: { app: STRIPE_APP_TAG },
} satisfies Stripe.BillingPortal.ConfigurationCreateParams;

async function ensurePortalConfiguration(): Promise<Stripe.BillingPortal.Configuration> {
  for await (const configuration of stripe.billingPortal.configurations.list({ limit: 100 })) {
    if (configuration.metadata?.app === STRIPE_APP_TAG) {
      return stripe.billingPortal.configurations.update(configuration.id, { ...portalSettings, active: true });
    }
  }
  return stripe.billingPortal.configurations.create(portalSettings);
}

function writeSecret(file: string, secret: string) {
  const line = `STRIPE_WEBHOOK_SECRET=${secret}`;
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const next = /^STRIPE_WEBHOOK_SECRET=.*$/m.test(current)
    ? current.replace(/^STRIPE_WEBHOOK_SECRET=.*$/m, line)
    : `${current}${current && !current.endsWith("\n") ? "\n" : ""}${line}\n`;
  fs.writeFileSync(file, next);
}

async function ensureWebhookEndpoint(url: string, secretFile: string | undefined) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("--webhook-url must be https");
  const events = [...HANDLED_STRIPE_EVENTS];
  for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 })) {
    if (endpoint.url === url) {
      const updated = await stripe.webhookEndpoints.update(endpoint.id, { enabled_events: events, disabled: false });
      console.log(`webhook endpoint: ${updated.id} (already existed; its signing secret is unchanged and not retrievable)`);
      return;
    }
  }
  if (!secretFile) throw new Error("--secret-file is required to store the new endpoint's signing secret");
  const endpoint = await stripe.webhookEndpoints.create({
    url,
    enabled_events: events,
    api_version: STRIPE_API_VERSION,
    description: "FS-04 billing (test mode)",
    metadata: { app: STRIPE_APP_TAG },
  });
  if (!endpoint.secret) throw new Error("Stripe did not return the endpoint's signing secret");
  writeSecret(path.resolve(secretFile), endpoint.secret);
  console.log(`webhook endpoint: ${endpoint.id} (signing secret written to ${secretFile} as STRIPE_WEBHOOK_SECRET)`);
}

const product = await ensureProduct();
const price = await ensurePrice(product);
const portal = await ensurePortalConfiguration();
console.log(`product: ${product.id}`);
console.log(`price: ${price.id} (lookup key ${PRO_PRICE_LOOKUP_KEY}, ${PLANS.PRO.prices.STRIPE.amount} USD/month)`);
console.log(`portal configuration: ${portal.id}`);
if (args["webhook-url"]) await ensureWebhookEndpoint(args["webhook-url"], args["secret-file"]);
