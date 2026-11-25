/**
 * The Stripe provider (BILLING_PROVIDER=stripe). Implemented and tested, not used in the demo:
 * Stripe onboarding in India is invite-only. The Stripe API is faked; signature verification,
 * event translation and the shared billing core are real.
 */
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setBillingProvider } from "../src/billing/index.js";
import { createRazorpayProvider } from "../src/billing/razorpay-provider.js";
import { createStripeProvider } from "../src/billing/stripe-provider.js";
import { prisma } from "../src/lib/prisma.js";
import { fakeRazorpayApi } from "./fake-razorpay.js";
import {
  checkoutSessionObject,
  fakeStripeApi,
  invoiceObject,
  signPayload,
  stripeEvent,
  subscriptionObject,
} from "./fake-stripe.js";
import { addMember, app, createWorkspace, registerUser, type TestUser } from "./helpers.js";

type Workspace = Awaited<ReturnType<typeof createWorkspace>>;

function postWebhook(event: object, header?: (payload: string) => string | undefined) {
  const payload = JSON.stringify(event);
  const signature = header ? header(payload) : signPayload(payload);
  const req = request(app).post("/api/billing/webhook").set("content-type", "application/json");
  if (signature !== undefined) req.set("stripe-signature", signature);
  return req.send(payload);
}

async function deliver(event: object) {
  const res = await postWebhook(event);
  expect(res.status).toBe(200);
  return res.body as { received: true; duplicate?: true; ignored?: string };
}

const billing = (user: TestUser, slug: string) => user.agent.get(`/api/w/${slug}/billing`);
const row = (ws: Workspace) => prisma.subscription.findUniqueOrThrow({ where: { workspaceId: ws.id } });

/** Owner starts Checkout (creates the Stripe customer), then the subscription becomes active Pro. */
async function upgrade(owner: TestUser, ws: Workspace) {
  expect((await owner.agent.post(`/api/w/${ws.slug}/billing/checkout`)).status).toBe(200);
  const customer = (await row(ws)).providerCustomerId!;
  const sub = subscriptionObject({ customer, workspaceId: ws.id });
  fakeStripeApi.subscriptions.set(sub.id, sub);
  await deliver(stripeEvent("checkout.session.completed", checkoutSessionObject({ customer, subscription: sub.id, workspaceId: ws.id })));
  return { customer, sub };
}

describe("billing with Stripe", () => {
  let owner: TestUser;
  let ws: Workspace;

  beforeEach(async () => {
    setBillingProvider(createStripeProvider(fakeStripeApi));
    owner = await registerUser("Owner");
    ws = await createWorkspace(owner, "Stripe");
  });

  afterAll(() => setBillingProvider(createRazorpayProvider(fakeRazorpayApi)));

  it("reports the provider and USD prices", async () => {
    const res = await billing(owner, ws.slug);
    expect(res.body).toMatchObject({
      provider: "stripe",
      plan: "FREE",
      billingConfigured: true,
      canOpenPortal: false,
      plans: { PRO: { price: { amount: 12, currency: "USD" } } },
    });
  });

  it("creates one customer per workspace and a subscription-mode Checkout Session", async () => {
    const first = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout`);
    expect(first.body).toEqual({ kind: "redirect", url: "https://checkout.stripe.com/c/pay/cs_test_fake" });
    await owner.agent.post(`/api/w/${ws.slug}/billing/checkout`).expect(200);
    expect(fakeStripeApi.calls.filter((c) => c.method === "createCustomer")).toHaveLength(1);
    expect(fakeStripeApi.calls.find((c) => c.method === "createCheckoutSession")!.input).toMatchObject({
      workspaceId: ws.id,
      successUrl: `http://localhost:5173/w/${ws.slug}/settings/billing?checkout=success`,
      cancelUrl: `http://localhost:5173/w/${ws.slug}/settings/billing?checkout=cancelled`,
    });
    expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "FREE", status: null });
  });

  it("opens the Customer Portal for the OWNER only", async () => {
    const before = await owner.agent.post(`/api/w/${ws.slug}/billing/portal`);
    expect([before.status, before.body.error.code]).toEqual([409, "NO_BILLING_ACCOUNT"]);
    const { customer } = await upgrade(owner, ws);

    const admin = await registerUser("Admin");
    await addMember(owner, ws.slug, admin, "ADMIN");
    expect((await admin.agent.post(`/api/w/${ws.slug}/billing/portal`)).status).toBe(403);

    const portal = await owner.agent.post(`/api/w/${ws.slug}/billing/portal`);
    expect(portal.body).toEqual({ url: "https://billing.stripe.com/p/session/test_fake" });
    expect(fakeStripeApi.calls.at(-1)).toEqual({
      method: "createPortalSession",
      input: { customerId: customer, returnUrl: `http://localhost:5173/w/${ws.slug}/settings/billing` },
    });
  });

  describe("webhook signature and idempotency", () => {
    it("rejects a missing, forged or stale signature", async () => {
      const event = stripeEvent("customer.subscription.updated", subscriptionObject({ customer: "cus_x" }));
      expect((await postWebhook(event, () => undefined)).status).toBe(400);
      expect((await postWebhook(event, (p) => signPayload(p, { secret: "whsec_wrong" }))).status).toBe(400);
      const stale = Math.floor(Date.now() / 1000) - 600;
      expect((await postWebhook(event, (p) => signPayload(p, { timestamp: stale }))).status).toBe(400);
      expect((await postWebhook(event, () => signPayload(JSON.stringify({ ...event, id: "evt_other" })))).status).toBe(400);
      expect(await prisma.processedBillingEvent.count()).toBe(0);
    });

    it("refuses live-mode events", async () => {
      expect((await postWebhook(stripeEvent("invoice.paid", {}, { livemode: true }))).status).toBe(400);
    });

    it("applies a replayed event only once", async () => {
      const { customer, sub } = await upgrade(owner, ws);
      const event = stripeEvent("customer.subscription.updated", { ...sub, cancel_at_period_end: true, customer });
      expect(await deliver(event)).toEqual({ received: true });
      const audits = await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "billing" } });
      expect(await deliver(event)).toEqual({ received: true, duplicate: true });
      const [a, b] = await Promise.all([postWebhook(event), postWebhook(event)]);
      expect([a.body.duplicate, b.body.duplicate]).toEqual([true, true]);
      expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "billing" } })).toBe(audits);
      expect(await prisma.processedBillingEvent.count({ where: { provider: "STRIPE", eventId: event.id } })).toBe(1);
    });

    it("acknowledges unhandled types and unknown customers without changing anything", async () => {
      expect(await deliver(stripeEvent("customer.created", { id: "cus_x" }))).toMatchObject({ ignored: "unhandled event type" });
      expect(await deliver(stripeEvent("customer.subscription.updated", subscriptionObject({ customer: "cus_unknown" })))).toMatchObject({
        ignored: "unknown workspace",
      });
      expect(await prisma.subscription.count()).toBe(0);
    });
  });

  describe("events", () => {
    it("checkout.session.completed switches the workspace to Pro", async () => {
      const { sub } = await upgrade(owner, ws);
      expect(await row(ws)).toMatchObject({ provider: "STRIPE", plan: "PRO", status: "active", providerSubscriptionId: sub.id });
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "PRO", status: "active", canOpenPortal: true });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, entityType: "billing" } });
      expect(audit).toMatchObject({ actorId: null, action: "billing.subscription_updated" });
    });

    it("customer.subscription.updated mirrors status and cancellation; deleted returns to Free", async () => {
      const { customer, sub } = await upgrade(owner, ws);
      const periodEnd = Math.floor(Date.now() / 1000) + 10 * 86400;
      await deliver(stripeEvent("customer.subscription.updated", subscriptionObject({ id: sub.id, customer, periodEnd, cancelAtPeriodEnd: true })));
      expect((await billing(owner, ws.slug)).body).toMatchObject({
        plan: "PRO",
        cancelAtPeriodEnd: true,
        canCancel: false,
        currentPeriodEnd: new Date(periodEnd * 1000).toISOString(),
      });
      await deliver(stripeEvent("customer.subscription.deleted", { ...sub, customer, status: "canceled" }));
      expect(await row(ws)).toMatchObject({ plan: "FREE", status: "canceled", cancelAtPeriodEnd: false });
    });

    it("invoice.payment_failed marks past_due and invoice.paid restores active", async () => {
      const { customer, sub } = await upgrade(owner, ws);
      await deliver(stripeEvent("invoice.payment_failed", invoiceObject({ customer, subscription: sub.id })));
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "PRO", status: "past_due" });
      const failed = await prisma.domainEvent.findFirstOrThrow({ where: { workspaceId: ws.id, type: "billing.payment_failed" } });
      expect(failed.payload).toMatchObject({ status: "past_due", amountDue: 1200, currency: "usd" });
      await deliver(stripeEvent("invoice.paid", invoiceObject({ customer, subscription: sub.id })));
      expect((await billing(owner, ws.slug)).body).toMatchObject({ status: "active" });
    });

    it("ignores an older snapshot that arrives after a newer one", async () => {
      const { customer, sub } = await upgrade(owner, ws);
      const t = Math.floor(Date.now() / 1000) + 60;
      await deliver(stripeEvent("customer.subscription.updated", subscriptionObject({ id: sub.id, customer }), { created: t }));
      await deliver(stripeEvent("customer.subscription.updated", subscriptionObject({ id: sub.id, customer, status: "unpaid" }), { created: t - 30 }));
      expect(await row(ws)).toMatchObject({ status: "active" });
    });

    it("cancels at period end through the API", async () => {
      await upgrade(owner, ws);
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/cancel`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ plan: "PRO", cancelAtPeriodEnd: true });
    });
  });
});
