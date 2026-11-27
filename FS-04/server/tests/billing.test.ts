/**
 * Billing with Razorpay (the demo provider, BILLING_PROVIDER=razorpay). The Razorpay API is faked;
 * payment and webhook signature checks, event translation and the billing core are real.
 */
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { envSchema } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import {
  checkoutResponse,
  fakeRazorpayApi,
  newEventId,
  paymentEntity,
  razorpayEvent,
  signWebhook,
  subscriptionEntity,
} from "./fake-razorpay.js";
import { addMember, app, createWorkspace, registerUser, type TestUser } from "./helpers.js";

type Workspace = Awaited<ReturnType<typeof createWorkspace>>;

function postWebhook(body: object, opts: { eventId?: string | null; signature?: (payload: string) => string | undefined } = {}) {
  const payload = JSON.stringify(body);
  const signature = opts.signature ? opts.signature(payload) : signWebhook(payload);
  const req = request(app).post("/api/billing/webhook").set("content-type", "application/json");
  if (signature !== undefined) req.set("x-razorpay-signature", signature);
  const eventId = opts.eventId === undefined ? newEventId() : opts.eventId;
  if (eventId !== null) req.set("x-razorpay-event-id", eventId);
  return req.send(payload);
}

async function deliver(body: object, eventId = newEventId()) {
  const res = await postWebhook(body, { eventId });
  expect(res.status).toBe(200);
  return res.body as { received: true; duplicate?: true; ignored?: string };
}

const billing = (user: TestUser, slug: string) => user.agent.get(`/api/w/${slug}/billing`);
const row = (ws: Workspace) => prisma.subscription.findUniqueOrThrow({ where: { workspaceId: ws.id } });
const createProject = (user: TestUser, slug: string, key: string) =>
  user.agent.post(`/api/w/${slug}/projects`).send({ key, name: `${key} project` });

/** Owner opens Checkout; returns the Razorpay subscription id Checkout would be opened with. */
async function startCheckout(owner: TestUser, ws: Workspace): Promise<string> {
  const res = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout`);
  expect(res.status).toBe(200);
  return res.body.subscriptionId as string;
}

/** Checkout, payment and confirmation: Razorpay now reports the subscription as active. */
async function upgrade(owner: TestUser, ws: Workspace) {
  const subscriptionId = await startCheckout(owner, ws);
  fakeRazorpayApi.subscriptions.set(subscriptionId, subscriptionEntity({ id: subscriptionId, status: "active", workspaceId: ws.id }));
  const res = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send(checkoutResponse(subscriptionId));
  expect(res.status).toBe(200);
  return subscriptionId;
}

describe("billing with Razorpay", () => {
  let owner: TestUser;
  let ws: Workspace;

  beforeEach(async () => {
    owner = await registerUser("Owner");
    ws = await createWorkspace(owner, "Billing");
  });

  describe("overview", () => {
    it("reports the Free plan, INR prices and usage for a new workspace", async () => {
      const res = await billing(owner, ws.slug);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        provider: "razorpay",
        plan: "FREE",
        status: null,
        cancelAtPeriodEnd: false,
        billingConfigured: true,
        canOpenPortal: false,
        canCancel: false,
        usage: {
          projects: { current: 0, limit: 2, overLimit: false, atLimit: false },
          members: { current: 1, limit: 5, overLimit: false, atLimit: false },
        },
        plans: { FREE: { price: { amount: 0, currency: "INR" } }, PRO: { price: { amount: 999, currency: "INR" }, limits: { maxProjects: null, maxMembers: 50 } } },
      });
    });

    it("is readable by every role", async () => {
      for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const) {
        const user = await registerUser(role);
        await addMember(owner, ws.slug, user, role);
        expect((await billing(user, ws.slug)).status).toBe(200);
      }
    });
  });

  describe("checkout", () => {
    it("creates a subscription and returns what Razorpay Checkout needs", async () => {
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        kind: "razorpay",
        keyId: "rzp_test_FS04UnitTests",
        subscriptionId: expect.stringMatching(/^sub_/),
        prefill: { email: owner.email, name: owner.name },
      });
      // Never the key secret.
      expect(JSON.stringify(res.body)).not.toContain("not_a_real_key_secret");
      expect(await row(ws)).toMatchObject({ provider: "RAZORPAY", providerSubscriptionId: res.body.subscriptionId, plan: "FREE" });
      // Opening Checkout alone does not change the plan or show a status.
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "FREE", status: null });
    });

    it("reuses the unpaid subscription of an abandoned checkout", async () => {
      const first = await startCheckout(owner, ws);
      const second = await startCheckout(owner, ws);
      expect(second).toBe(first);
      expect(fakeRazorpayApi.calls.filter((c) => c.method === "createSubscription")).toHaveLength(1);
    });

    it("refuses Checkout when already on Pro", async () => {
      await upgrade(owner, ws);
      const again = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout`);
      expect([again.status, again.body.error.code]).toEqual([409, "ALREADY_SUBSCRIBED"]);
    });

    it("has no customer portal", async () => {
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/portal`);
      expect([res.status, res.body.error.code]).toEqual([409, "UNSUPPORTED_FOR_PROVIDER"]);
    });
  });

  describe("payment signature (checkout confirmation)", () => {
    it("accepts a valid signature and switches to Pro before any webhook", async () => {
      const subscriptionId = await upgrade(owner, ws);
      expect(await row(ws)).toMatchObject({ plan: "PRO", status: "active", providerSubscriptionId: subscriptionId });
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "PRO", status: "active", canCancel: true });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, action: "billing.checkout_confirmed" } });
      expect(audit.actorId).toBe(owner.id);
    });

    it("rejects an invalid signature and changes nothing", async () => {
      const subscriptionId = await startCheckout(owner, ws);
      fakeRazorpayApi.subscriptions.set(subscriptionId, subscriptionEntity({ id: subscriptionId, status: "active" }));
      const forged = checkoutResponse(subscriptionId, "some_other_secret_value");
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send(forged);
      expect(res.status).toBe(400);
      // A valid signature for a different payment id does not carry over.
      const valid = checkoutResponse(subscriptionId);
      const swapped = await owner.agent
        .post(`/api/w/${ws.slug}/billing/checkout/confirm`)
        .send({ ...valid, paymentId: "pay_SomethingElse" });
      expect(swapped.status).toBe(400);
      expect((await row(ws)).plan).toBe("FREE");
      expect(fakeRazorpayApi.calls.some((c) => c.method === "fetchSubscription" && c.input === subscriptionId)).toBe(false);
    });

    it("rejects a correctly signed payment for a subscription that is not this workspace's", async () => {
      const otherOwner = await registerUser("Other");
      const other = await createWorkspace(otherOwner, "Other");
      const otherSub = await startCheckout(otherOwner, other);
      fakeRazorpayApi.subscriptions.set(otherSub, subscriptionEntity({ id: otherSub, status: "active" }));
      await startCheckout(owner, ws);
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send(checkoutResponse(otherSub));
      expect(res.status).toBe(404);
      expect((await row(ws)).plan).toBe("FREE");
      expect((await row(other)).plan).toBe("FREE");
    });

    it("treats a replayed confirmation as a no-op", async () => {
      const subscriptionId = await startCheckout(owner, ws);
      fakeRazorpayApi.subscriptions.set(subscriptionId, subscriptionEntity({ id: subscriptionId, status: "active" }));
      const paid = checkoutResponse(subscriptionId);
      await owner.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send(paid).expect(200);
      const audits = await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "billing" } });
      const again = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send(paid);
      expect(again.status).toBe(200);
      expect(again.body.plan).toBe("PRO");
      expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "billing" } })).toBe(audits);
    });

    it("validates the request body", async () => {
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send({ paymentId: "x" });
      expect(res.status).toBe(400);
    });
  });

  describe("webhook signature and idempotency", () => {
    it("rejects a missing or forged signature, and a missing event id", async () => {
      const body = razorpayEvent("subscription.activated", { subscription: subscriptionEntity({}) });
      expect((await postWebhook(body, { signature: () => undefined })).status).toBe(400);
      expect((await postWebhook(body, { signature: (p) => signWebhook(p, "wrong_webhook_secret_value") })).status).toBe(400);
      expect((await postWebhook(body, { signature: () => "zz" })).status).toBe(400);
      // Signature over a different body.
      expect((await postWebhook(body, { signature: () => signWebhook(JSON.stringify({ ...body, event: "x" })) })).status).toBe(400);
      expect((await postWebhook(body, { eventId: null })).status).toBe(400);
      expect(await prisma.processedBillingEvent.count()).toBe(0);
    });

    it("applies a replayed event only once (same X-Razorpay-Event-Id)", async () => {
      const subscriptionId = await startCheckout(owner, ws);
      const body = razorpayEvent("subscription.activated", { subscription: subscriptionEntity({ id: subscriptionId, workspaceId: ws.id }) });
      const eventId = newEventId();
      expect(await deliver(body, eventId)).toEqual({ received: true });
      const audits = await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "billing" } });

      expect(await deliver(body, eventId)).toEqual({ received: true, duplicate: true });
      const [a, b] = await Promise.all([postWebhook(body, { eventId }), postWebhook(body, { eventId })]);
      expect([a.body.duplicate, b.body.duplicate]).toEqual([true, true]);
      expect(await prisma.auditLog.count({ where: { workspaceId: ws.id, entityType: "billing" } })).toBe(audits);
      expect(await prisma.processedBillingEvent.count({ where: { provider: "RAZORPAY", eventId } })).toBe(1);
    });

    it("acknowledges unhandled types and unknown subscriptions without changing anything", async () => {
      expect(await deliver({ event: "order.paid", payload: {}, created_at: 1 })).toMatchObject({ ignored: "unhandled event type" });
      const orphan = razorpayEvent("subscription.activated", { subscription: subscriptionEntity({ id: "sub_Unknown" }) });
      expect(await deliver(orphan)).toMatchObject({ ignored: "unknown workspace" });
      expect(await prisma.subscription.count()).toBe(0);
    });
  });

  describe("webhook events", () => {
    const sub = (id: string, status: string, extra: { currentEnd?: number } = {}) =>
      subscriptionEntity({ id, status, workspaceId: ws.id, ...extra });

    it("subscription.activated switches to Pro with the period end; system actor", async () => {
      const id = await startCheckout(owner, ws);
      const currentEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
      await deliver(razorpayEvent("subscription.activated", { subscription: sub(id, "active", { currentEnd }) }));
      expect(await row(ws)).toMatchObject({ plan: "PRO", status: "active", currentPeriodEnd: new Date(currentEnd * 1000) });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, entityType: "billing" } });
      expect(audit).toMatchObject({ actorId: null, action: "billing.subscription_updated" });
      expect(await prisma.domainEvent.count({ where: { workspaceId: ws.id, type: "billing.subscription_updated", actorId: null } })).toBe(1);
      const log = await owner.agent.get(`/api/w/${ws.slug}/audit-log?entityType=billing`);
      expect(log.body.data[0]).toMatchObject({ action: "billing.subscription_updated", actor: null });
    });

    it("subscription.charged keeps Pro active and records the payment", async () => {
      const id = await startCheckout(owner, ws);
      await deliver(razorpayEvent("subscription.charged", { subscription: sub(id, "active"), payment: paymentEntity({ subscriptionId: id }) }));
      expect(await row(ws)).toMatchObject({ plan: "PRO", status: "active" });
      const paid = await prisma.domainEvent.findFirstOrThrow({ where: { workspaceId: ws.id, type: "billing.payment_succeeded" } });
      expect(paid.payload).toMatchObject({ amount: 99_900, currency: "INR" });
    });

    it("subscription.pending keeps Pro as past_due; subscription.halted drops to Free", async () => {
      const id = await upgrade(owner, ws);
      const t = Math.floor(Date.now() / 1000) + 5;
      await deliver(razorpayEvent("subscription.pending", { subscription: sub(id, "pending") }, t));
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "PRO", status: "past_due" });
      await deliver(razorpayEvent("subscription.halted", { subscription: sub(id, "halted") }, t + 1));
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "FREE", status: "unpaid" });
    });

    it("subscription.cancelled and subscription.completed return the workspace to Free", async () => {
      const id = await upgrade(owner, ws);
      await owner.agent.post(`/api/w/${ws.slug}/billing/cancel`).expect(200);
      const t = Math.floor(Date.now() / 1000) + 5;
      await deliver(razorpayEvent("subscription.cancelled", { subscription: sub(id, "cancelled") }, t));
      expect(await row(ws)).toMatchObject({ plan: "PRO", status: "canceled", cancelAtPeriodEnd: false });
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "FREE", status: "canceled", usage: { projects: { limit: 2 } } });

      const other = await registerUser("Completer");
      const ws2 = await createWorkspace(other, "Done");
      const id2 = await upgrade(other, ws2);
      await deliver(razorpayEvent("subscription.completed", { subscription: subscriptionEntity({ id: id2, status: "completed" }) }, t));
      expect((await billing(other, ws2.slug)).body).toMatchObject({ plan: "FREE", status: "canceled" });
    });

    it("payment.failed records the payment and takes the status from Razorpay's subscription", async () => {
      const id = await upgrade(owner, ws);
      fakeRazorpayApi.invoices.set("inv_Test1", id);
      // Razorpay retrying a renewal: the subscription itself has moved to pending.
      fakeRazorpayApi.subscriptions.set(id, subscriptionEntity({ id, status: "pending", workspaceId: ws.id }));
      const t = Math.floor(Date.now() / 1000) + 5;
      await deliver(razorpayEvent("payment.failed", { payment: { ...paymentEntity({ invoiceId: "inv_Test1" }), error_description: "Card declined" } }, t));
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "PRO", status: "past_due" });
      const failed = await prisma.domainEvent.findFirstOrThrow({ where: { workspaceId: ws.id, type: "billing.payment_failed" } });
      expect(failed.payload).toMatchObject({ amount: 99_900, errorDescription: "Card declined" });
    });

    it("a refused one-off charge leaves an active subscription active (seen in production)", async () => {
      const id = await upgrade(owner, ws);
      const t = Math.floor(Date.now() / 1000) + 5;
      // Razorpay refuses an extra "Charge this now" but the subscription stays active.
      await deliver(
        razorpayEvent(
          "payment.failed",
          { payment: { ...paymentEntity({ subscriptionId: id }), error_code: "BAD_REQUEST_ERROR", error_description: "Mandate debit not as per frequency" } },
          t,
        ),
      );
      expect((await billing(owner, ws.slug)).body).toMatchObject({ plan: "PRO", status: "active" });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, action: "billing.payment_failed" } });
      expect(audit.after).toMatchObject({ errorDescription: "Mandate debit not as per frequency" });
      expect(audit.after).not.toHaveProperty("status");
    });

    it("ignores an older event that arrives after a newer one", async () => {
      const id = await startCheckout(owner, ws);
      const t = Math.floor(Date.now() / 1000) + 60;
      await deliver(razorpayEvent("subscription.activated", { subscription: sub(id, "active") }, t));
      await deliver(razorpayEvent("subscription.halted", { subscription: sub(id, "halted") }, t - 30));
      expect(await row(ws)).toMatchObject({ status: "active" });
    });

    it("never touches another workspace, whatever the notes say", async () => {
      const otherOwner = await registerUser("Other");
      const other = await createWorkspace(otherOwner, "Other");
      await startCheckout(otherOwner, other);
      const before = await row(other);
      const id = await startCheckout(owner, ws);
      await deliver(razorpayEvent("subscription.activated", { subscription: subscriptionEntity({ id, status: "active", workspaceId: other.id }) }));
      expect(await row(other)).toEqual(before);
      expect((await row(ws)).plan).toBe("PRO");
      expect(await prisma.auditLog.count({ where: { workspaceId: other.id, entityType: "billing" } })).toBe(0);
    });
  });

  describe("events from other apps on the shared Razorpay account (FS-03)", () => {
    it("ignores payments and subscriptions not tied to an FS-04 subscription (200, nothing changes)", async () => {
      const subscriptionId = await upgrade(owner, ws);
      const before = await row(ws);
      const audits = await prisma.auditLog.count({ where: { workspaceId: ws.id } });
      fakeRazorpayApi.calls = [];

      // An FS-03 course order that failed: tagged for FS-03, no subscription, no invoice.
      const fs03Order = { ...paymentEntity(), order_id: "order_Fs03Course", notes: { app: "fs03", courseId: "c-1" } };
      expect(await deliver(razorpayEvent("payment.failed", { payment: fs03Order }))).toMatchObject({ ignored: "unknown workspace" });

      // Payment notes are never trusted, even when they name a real FS-04 workspace.
      const spoofed = { ...paymentEntity(), notes: { app: "fs04", workspaceId: ws.id } };
      expect(await deliver(razorpayEvent("payment.failed", { payment: spoofed }))).toMatchObject({ ignored: "unknown workspace" });

      // An invoice of someone else's subscription.
      fakeRazorpayApi.invoices.set("inv_Fs03", "sub_Fs03Other");
      expect(await deliver(razorpayEvent("payment.failed", { payment: paymentEntity({ invoiceId: "inv_Fs03" }) }))).toMatchObject({
        ignored: "unknown workspace",
      });

      // A subscription created by another app, even if its notes carry an FS-04 workspace id.
      const foreignSub = { ...subscriptionEntity({ id: "sub_Fs03Other", status: "halted" }), notes: { app: "fs03", workspaceId: ws.id } };
      expect(await deliver(razorpayEvent("subscription.halted", { subscription: foreignSub }))).toMatchObject({ ignored: "unknown workspace" });

      // Event types billing does not handle (the FS-03 order flow).
      expect(await deliver({ entity: "event", event: "order.paid", payload: {}, created_at: 1 })).toMatchObject({ ignored: "unhandled event type" });
      expect(await deliver({ entity: "event", event: "payment.captured", payload: {}, created_at: 1 })).toMatchObject({ ignored: "unhandled event type" });

      expect(await row(ws)).toEqual(before);
      expect((await row(ws)).providerSubscriptionId).toBe(subscriptionId);
      expect(await prisma.auditLog.count({ where: { workspaceId: ws.id } })).toBe(audits);
      // Foreign subscriptions are never fetched from Razorpay.
      expect(fakeRazorpayApi.calls.some((c) => c.method === "fetchSubscription")).toBe(false);
    });
  });

  describe("cancel at end of billing cycle", () => {
    it("schedules cancellation, keeps Pro until the cycle ends, and refuses a second time", async () => {
      const id = await upgrade(owner, ws);
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/cancel`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ plan: "PRO", cancelAtPeriodEnd: true, canCancel: false });
      expect(fakeRazorpayApi.calls).toContainEqual({ method: "cancelAtCycleEnd", input: id });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id, action: "billing.cancel_scheduled" } });
      expect(audit.actorId).toBe(owner.id);

      const again = await owner.agent.post(`/api/w/${ws.slug}/billing/cancel`);
      expect([again.status, again.body.error.code]).toEqual([409, "ALREADY_CANCELLING"]);
    });

    it("refuses when there is no active subscription", async () => {
      const res = await owner.agent.post(`/api/w/${ws.slug}/billing/cancel`);
      expect([res.status, res.body.error.code]).toEqual([409, "NO_ACTIVE_SUBSCRIPTION"]);
    });
  });

  describe("permissions and isolation", () => {
    it("lets only the OWNER open Checkout, confirm a payment or cancel", async () => {
      const id = await upgrade(owner, ws);
      for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const) {
        const user = await registerUser(role);
        await addMember(owner, ws.slug, user, role);
        const statuses = [
          (await user.agent.post(`/api/w/${ws.slug}/billing/checkout`)).status,
          (await user.agent.post(`/api/w/${ws.slug}/billing/checkout/confirm`).send(checkoutResponse(id))).status,
          (await user.agent.post(`/api/w/${ws.slug}/billing/cancel`)).status,
          (await user.agent.post(`/api/w/${ws.slug}/billing/portal`)).status,
        ];
        expect([role, statuses]).toEqual([role, [403, 403, 403, 403]]);
      }
      expect(fakeRazorpayApi.calls.some((c) => c.method === "cancelAtCycleEnd")).toBe(false);
    });

    it("hides another workspace's billing (404)", async () => {
      const stranger = await registerUser("Stranger");
      await createWorkspace(stranger, "Mine");
      for (const [method, path] of [
        ["get", "/billing"],
        ["post", "/billing/checkout"],
        ["post", "/billing/checkout/confirm"],
        ["post", "/billing/cancel"],
        ["post", "/billing/portal"],
      ] as const) {
        expect((await stranger.agent[method](`/api/w/${ws.slug}${path}`)).status).toBe(404);
      }
    });
  });

  describe("plan limits", () => {
    it("allows 2 projects on Free and returns 402 PLAN_LIMIT_REACHED for the 3rd", async () => {
      expect((await createProject(owner, ws.slug, "ONE")).status).toBe(201);
      expect((await createProject(owner, ws.slug, "TWO")).status).toBe(201);
      const third = await createProject(owner, ws.slug, "THREE");
      expect(third.status).toBe(402);
      expect(third.body.error).toMatchObject({
        code: "PLAN_LIMIT_REACHED",
        details: { resource: "projects", limit: 2, current: 2, plan: "FREE", upgradePath: `/w/${ws.slug}/settings/billing` },
      });
      expect(third.body.error.message).toMatch(/Upgrade to Pro/);
      expect(await prisma.project.count({ where: { workspaceId: ws.id } })).toBe(2);
    });

    it("does not let concurrent creates overshoot the limit", async () => {
      expect((await createProject(owner, ws.slug, "ONE")).status).toBe(201);
      const results = await Promise.all(["AAA", "BBB", "CCC"].map((k) => createProject(owner, ws.slug, k)));
      expect(results.map((r) => r.status).sort()).toEqual([201, 402, 402]);
      expect(await prisma.project.count({ where: { workspaceId: ws.id } })).toBe(2);
    });

    it("allows 5 members on Free and returns 402 for the 6th", async () => {
      for (let i = 0; i < 4; i++) await addMember(owner, ws.slug, await registerUser(`M${i}`), "MEMBER");
      const sixth = await registerUser("Sixth");
      const res = await owner.agent.post(`/api/w/${ws.slug}/members`).send({ email: sixth.email, role: "MEMBER" });
      expect(res.status).toBe(402);
      expect(res.body.error.details).toMatchObject({ resource: "members", limit: 5, current: 5 });
    });

    it("lifts the limits on Pro, and after a downgrade keeps data but blocks new creation", async () => {
      await createProject(owner, ws.slug, "ONE");
      await createProject(owner, ws.slug, "TWO");
      const id = await upgrade(owner, ws);
      expect((await createProject(owner, ws.slug, "THREE")).status).toBe(201);
      for (let i = 0; i < 5; i++) await addMember(owner, ws.slug, await registerUser(`P${i}`), "MEMBER");

      await deliver(razorpayEvent("subscription.cancelled", { subscription: subscriptionEntity({ id, status: "cancelled" }) }, Math.floor(Date.now() / 1000) + 5));
      expect(await prisma.project.count({ where: { workspaceId: ws.id } })).toBe(3);
      expect(await prisma.membership.count({ where: { workspaceId: ws.id } })).toBe(6);
      expect((await createProject(owner, ws.slug, "FOUR")).status).toBe(402);
      const extra = await registerUser("Extra");
      expect((await owner.agent.post(`/api/w/${ws.slug}/members`).send({ email: extra.email, role: "MEMBER" })).status).toBe(402);
      expect((await billing(owner, ws.slug)).body.usage).toMatchObject({
        projects: { current: 3, limit: 2, overLimit: true },
        members: { current: 6, limit: 5, overLimit: true },
      });
      expect((await owner.agent.get(`/api/w/${ws.slug}/projects`)).body.data).toHaveLength(3);
    });
  });

  describe("configuration", () => {
    const base = {
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      JWT_SECRET: "x".repeat(32),
      WEBHOOK_SECRET_KEY: Buffer.alloc(32).toString("base64"),
    };
    const razorpay = { RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "secret-value", RAZORPAY_WEBHOOK_SECRET: "w".repeat(32) };

    it("refuses anything but test-mode keys", () => {
      expect(envSchema.safeParse({ ...base, RAZORPAY_KEY_ID: "rzp_live_abc" }).success).toBe(false);
      expect(envSchema.safeParse({ ...base, RAZORPAY_KEY_ID: "rzp_test_abc" }).success).toBe(true);
      expect(envSchema.safeParse({ ...base, STRIPE_SECRET_KEY: "sk_live_abc" }).success).toBe(false);
      expect(envSchema.safeParse({ ...base, STRIPE_SECRET_KEY: "rk_live_abc" }).success).toBe(false);
      expect(envSchema.safeParse({ ...base, STRIPE_SECRET_KEY: "sk_test_abc" }).success).toBe(true);
      expect(envSchema.safeParse({ ...base, BILLING_PROVIDER: "paypal" }).success).toBe(false);
    });

    it("requires the selected provider's settings in production", () => {
      const prod = { ...base, NODE_ENV: "production" };
      expect(envSchema.safeParse(prod).success).toBe(false);
      expect(envSchema.safeParse({ ...prod, ...razorpay }).success).toBe(true);
      expect(envSchema.safeParse({ ...prod, ...razorpay, BILLING_PROVIDER: "stripe" }).success).toBe(false);
      expect(
        envSchema.safeParse({
          ...prod,
          BILLING_PROVIDER: "stripe",
          STRIPE_SECRET_KEY: "sk_test_abc",
          STRIPE_WEBHOOK_SECRET: "whsec_abc",
          APP_BASE_URL: "https://example.test",
        }).success,
      ).toBe(true);
    });
  });
});
