import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { checkoutSignature, setOrdersApi, webhookSignature, type RazorpayOrdersApi } from "../src/modules/payments/razorpay.js";
import { PLATFORM_FEE_PERCENT, splitAmount } from "../src/modules/payments/payments.service.js";
import { app, enroll, publishedCourse, registerUser, unique, type TestUser } from "./helpers.js";

export const KEY_SECRET = "unit_test_key_secret";
export const WEBHOOK_SECRET = "unit_test_webhook_secret_0123456789";

interface CreatedOrder {
  amount: number;
  currency: string;
  notes: Record<string, string>;
}
const created = new Map<string, CreatedOrder>();

/** Razorpay stand-in: records the order a purchase asks for and hands back an id. */
const fakeOrders: RazorpayOrdersApi = {
  async createOrder(input) {
    const id = `order_${unique()}`;
    created.set(id, { amount: input.amount, currency: input.currency, notes: input.notes });
    return { id, amount: input.amount, currency: input.currency };
  },
};

beforeEach(() => {
  created.clear();
  setOrdersApi(fakeOrders);
});

const PRICE = 49_900;

/** A published course priced at ₹499.00 and a student who is about to buy it. */
async function shop() {
  const setup = await publishedCourse({ priceCents: PRICE });
  const student = await registerUser("STUDENT");
  return { ...setup, student };
}

async function startCheckout(student: TestUser, courseId: string) {
  const res = await student.agent.post(`/api/courses/${courseId}/checkout`);
  expect(res.status).toBe(201);
  return res.body as { orderId: string; keyId: string; amount: number; currency: string };
}

const paymentId = () => `pay_${unique()}`;

function confirmBody(orderId: string, payId = paymentId(), secret = KEY_SECRET) {
  return { orderId, paymentId: payId, signature: checkoutSignature(orderId, payId, secret) };
}

/** Posts a webhook the way Razorpay does: the raw body, signed with the webhook secret. */
function postWebhook(event: object, options: { eventId?: string; secret?: string; signature?: string | null } = {}) {
  const raw = JSON.stringify(event);
  const req = request(app)
    .post("/api/payments/webhook")
    .set("Content-Type", "application/json")
    .set("x-razorpay-event-id", options.eventId ?? `evt_${unique()}`);
  if (options.signature !== null) req.set("x-razorpay-signature", options.signature ?? webhookSignature(raw, options.secret ?? WEBHOOK_SECRET));
  return req.send(raw);
}

function capturedEvent(orderId: string, payId: string, overrides: { notes?: object | null; amount?: number; currency?: string } = {}) {
  const notes = overrides.notes === undefined ? { app: "fs03" } : overrides.notes;
  return {
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: payId,
          order_id: orderId,
          amount: overrides.amount ?? PRICE,
          currency: overrides.currency ?? "INR",
          ...(notes ? { notes } : {}),
        },
      },
    },
  };
}

function orderPaidEvent(orderId: string, payId: string) {
  return {
    event: "order.paid",
    payload: {
      payment: { entity: { id: payId, order_id: orderId, amount: PRICE, currency: "INR", notes: { app: "fs03" } } },
      order: { entity: { id: orderId, amount: PRICE, currency: "INR", notes: { app: "fs03" } } },
    },
  };
}

const enrollmentCount = (courseId: string) => prisma.enrollment.count({ where: { courseId } });

describe("fee split", () => {
  it("keeps 20 % for the platform and gives the instructor the rest", () => {
    expect(PLATFORM_FEE_PERCENT).toBe(20);
    expect(splitAmount(49_900)).toEqual({ platformFeeCents: 9_980, instructorShareCents: 39_920 });
    expect(splitAmount(100)).toEqual({ platformFeeCents: 20, instructorShareCents: 80 });
  });

  it("rounds the fee to the nearest paisa and the two parts always add up", () => {
    expect(splitAmount(333)).toEqual({ platformFeeCents: 67, instructorShareCents: 266 }); // 66.6 → 67
    expect(splitAmount(102)).toEqual({ platformFeeCents: 20, instructorShareCents: 82 }); // 20.4 → 20
    for (let amount = 100; amount <= 5_000; amount++) {
      const { platformFeeCents, instructorShareCents } = splitAmount(amount);
      expect(platformFeeCents + instructorShareCents).toBe(amount);
      expect(Math.abs(platformFeeCents - amount * 0.2)).toBeLessThanOrEqual(0.5);
    }
  });
});

describe("checkout", () => {
  it("creates a Razorpay order tagged for FS-03 and stores the payment with its fee split", async () => {
    const { course, student, instructor } = await shop();
    const start = await startCheckout(student, course.id);

    expect(start).toMatchObject({ keyId: "rzp_test_unitkey", amount: PRICE, currency: "INR" });
    const order = created.get(start.orderId)!;
    expect(order.notes).toEqual({ app: "fs03", courseId: course.id, userId: student.id });

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: start.orderId } });
    expect(payment).toMatchObject({
      userId: student.id,
      courseId: course.id,
      instructorId: instructor.id,
      amountCents: PRICE,
      currency: "inr",
      platformFeeCents: 9_980,
      instructorShareCents: 39_920,
      status: "CREATED",
      paidAt: null,
    });
    // Nothing is granted until the payment is confirmed.
    expect(await enrollmentCount(course.id)).toBe(0);
  });

  it("does not offer a free course, to instructors, or for a course you already own", async () => {
    const free = await publishedCourse({ priceCents: 0 });
    const student = await registerUser("STUDENT");
    const freeRes = await student.agent.post(`/api/courses/${free.course.id}/checkout`);
    expect(freeRes.status).toBe(409);
    expect(freeRes.body.error.code).toBe("COURSE_IS_FREE");

    const paid = await shop();
    const byInstructor = await paid.instructor.agent.post(`/api/courses/${paid.course.id}/checkout`);
    expect(byInstructor.status).toBe(403); // checkout is for student accounts

    await prisma.enrollment.create({ data: { userId: paid.student.id, courseId: paid.course.id, source: "PURCHASE" } });
    const owned = await paid.student.agent.post(`/api/courses/${paid.course.id}/checkout`);
    expect(owned.status).toBe(409);
    expect(owned.body.error.code).toBe("ALREADY_ENROLLED");
    expect(created.size).toBe(0);
  });

  it("requires a signed-in student and a published course", async () => {
    const { course } = await shop();
    expect((await request(app).post(`/api/courses/${course.id}/checkout`)).status).toBe(401);
    const student = await registerUser("STUDENT");
    expect((await student.agent.post(`/api/courses/${crypto.randomUUID()}/checkout`)).status).toBe(404);
  });

  it("still answers 402 on the plain enroll route of a paid course", async () => {
    const { course, student } = await shop();
    const res = await student.agent.post(`/api/courses/${course.id}/enroll`);
    expect(res.status).toBe(402);
  });
});

describe("payment signature (checkout confirmation)", () => {
  it("accepts a valid signature, enrolls the student and marks the payment paid", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const body = confirmBody(orderId);

    const res = await student.agent.post(`/api/courses/${course.id}/checkout/confirm`).send(body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enrolled: true, courseId: course.id });

    const enrollment = await prisma.enrollment.findUniqueOrThrow({ where: { userId_courseId: { userId: student.id, courseId: course.id } } });
    expect(enrollment.source).toBe("PURCHASE");
    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    expect(payment).toMatchObject({ status: "PAID", providerPaymentId: body.paymentId });
    expect(payment.paidAt).toBeInstanceOf(Date);

    // The student can now open the lessons.
    expect((await student.agent.get(`/api/learn/courses/${course.id}`)).body.viewer).toBe("ENROLLED");
  });

  it("rejects an invalid signature and grants nothing", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const good = confirmBody(orderId);

    const cases = [
      { ...good, signature: "0".repeat(64) },
      { ...good, signature: "not-hex" },
      { ...good, paymentId: "pay_other" }, // signature belongs to a different payment id
      confirmBody(orderId, paymentId(), "a_different_secret"),
    ];
    for (const body of cases) {
      const res = await student.agent.post(`/api/courses/${course.id}/checkout/confirm`).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_PAYMENT_SIGNATURE");
    }
    expect(await enrollmentCount(course.id)).toBe(0);
    expect((await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } })).status).toBe("CREATED");
  });

  it("is idempotent: confirming the same payment again changes nothing", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const body = confirmBody(orderId);
    const first = await student.agent.post(`/api/courses/${course.id}/checkout/confirm`).send(body);
    const before = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });

    const again = await student.agent.post(`/api/courses/${course.id}/checkout/confirm`).send(body);
    expect(again.status).toBe(first.status);
    expect(await enrollmentCount(course.id)).toBe(1);
    expect(await prisma.payment.count({ where: { courseId: course.id } })).toBe(1);
    const after = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    expect(after.paidAt).toEqual(before.paidAt);
  });

  it("a valid signature replayed by another account, or for another course, is refused", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const body = confirmBody(orderId);

    const thief = await registerUser("STUDENT");
    const stolen = await thief.agent.post(`/api/courses/${course.id}/checkout/confirm`).send(body);
    expect(stolen.status).toBe(404);

    const other = await shop();
    const wrongCourse = await student.agent.post(`/api/courses/${other.course.id}/checkout/confirm`).send(body);
    expect(wrongCourse.status).toBe(404);

    expect(await enrollmentCount(course.id)).toBe(0);
    expect(await enrollmentCount(other.course.id)).toBe(0);
  });
});

describe("webhook", () => {
  it("refuses a missing or invalid signature", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const event = capturedEvent(orderId, paymentId());

    const missing = await postWebhook(event, { signature: null });
    expect(missing.status).toBe(400);
    const wrongSecret = await postWebhook(event, { secret: "someone_elses_secret_0123456789" });
    expect(wrongSecret.status).toBe(400);
    const tampered = await postWebhook(event, { signature: "ab".repeat(32) });
    expect(tampered.status).toBe(400);
    expect(tampered.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");

    // A body altered after signing no longer verifies.
    const raw = JSON.stringify(event);
    const signature = webhookSignature(raw, WEBHOOK_SECRET);
    const altered = await request(app)
      .post("/api/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-razorpay-event-id", "evt_x")
      .set("x-razorpay-signature", signature)
      .send(raw.replace(String(PRICE), "1"));
    expect(altered.status).toBe(400);

    expect(await enrollmentCount(course.id)).toBe(0);
  });

  it("payment.captured enrolls the student and records the payment", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const payId = paymentId();

    const res = await postWebhook(capturedEvent(orderId, payId));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });

    const payment = await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } });
    expect(payment).toMatchObject({ status: "PAID", providerPaymentId: payId });
    expect(await enrollmentCount(course.id)).toBe(1);
  });

  it("is idempotent: a replayed event and the sibling order.paid event apply once", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const payId = paymentId();
    const eventId = `evt_${unique()}`;

    expect((await postWebhook(capturedEvent(orderId, payId), { eventId })).body).toEqual({ received: true });
    const paidAt = (await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } })).paidAt;

    const replay = await postWebhook(capturedEvent(orderId, payId), { eventId });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ received: true, duplicate: true });

    // Razorpay sends order.paid for the same payment under its own event id.
    const sibling = await postWebhook(orderPaidEvent(orderId, payId));
    expect(sibling.status).toBe(200);

    expect(await enrollmentCount(course.id)).toBe(1);
    expect(await prisma.payment.count({ where: { courseId: course.id } })).toBe(1);
    expect((await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } })).paidAt).toEqual(paidAt);
    expect(await prisma.processedPaymentEvent.count()).toBe(2);
  });

  it("order.paid alone enrolls the student too", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    expect((await postWebhook(orderPaidEvent(orderId, paymentId()))).status).toBe(200);
    expect(await enrollmentCount(course.id)).toBe(1);
  });

  it("the checkout confirmation and the webhook racing settle the order once", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    const body = confirmBody(orderId);

    const results = await Promise.all([
      student.agent.post(`/api/courses/${course.id}/checkout/confirm`).send(body),
      postWebhook(capturedEvent(orderId, body.paymentId)),
      postWebhook(orderPaidEvent(orderId, body.paymentId)),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await enrollmentCount(course.id)).toBe(1);
    expect((await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } })).providerPaymentId).toBe(body.paymentId);
  });

  describe("events of other apps on the shared Razorpay account", () => {
    it("answers 200 and applies nothing for a payment tagged for FS-04 or untagged", async () => {
      const { course, student } = await shop();
      const { orderId } = await startCheckout(student, course.id);

      // Even an order id we know is not applied when the event is not tagged fs03.
      for (const notes of [{ app: "fs04", workspaceId: "w-1" }, {}, null]) {
        const res = await postWebhook(capturedEvent(orderId, paymentId(), { notes }));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ received: true, ignored: "not an fs03 event" });
      }
      expect(await enrollmentCount(course.id)).toBe(0);
      expect((await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } })).status).toBe("CREATED");
      expect(await prisma.processedPaymentEvent.count()).toBe(0);
    });

    it("answers 200 and applies nothing for FS-04 subscription events and other event types", async () => {
      const subscriptionCharged = {
        event: "subscription.charged",
        payload: {
          subscription: { entity: { id: "sub_123", plan_id: "plan_x", status: "active", notes: { app: "fs04", workspaceId: "w-1" } } },
          payment: { entity: { id: "pay_sub", amount: 99_900, currency: "INR", invoice_id: "inv_1" } },
        },
      };
      const failed = { event: "payment.failed", payload: { payment: { entity: { id: "pay_f", order_id: "order_f", notes: { app: "fs03" } } } } };
      for (const event of [subscriptionCharged, failed]) {
        const res = await postWebhook(event);
        expect(res.status).toBe(200);
        expect(res.body.received).toBe(true);
        expect(res.body.ignored).toBeTruthy();
      }
      expect(await prisma.enrollment.count()).toBe(0);
    });

    it("answers 200 and applies nothing for an fs03-tagged event of an order we never created", async () => {
      const res = await postWebhook(capturedEvent("order_unknown", paymentId()));
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true, ignored: "unknown order" });
      expect(await prisma.enrollment.count()).toBe(0);
    });
  });

  it("does not grant a course when the paid amount differs from the order", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);

    const res = await postWebhook(capturedEvent(orderId, paymentId(), { amount: 100 }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, ignored: "amount mismatch" });
    expect(await enrollmentCount(course.id)).toBe(0);
    expect((await prisma.payment.findUniqueOrThrow({ where: { providerOrderId: orderId } })).status).toBe("CREATED");

    const wrongCurrency = await postWebhook(capturedEvent(orderId, paymentId(), { currency: "USD" }));
    expect(wrongCurrency.body.ignored).toBe("amount mismatch");
  });
});

describe("enrolled students and the course list", () => {
  it("a purchased course appears in the student's enrollments", async () => {
    const { course, student } = await shop();
    const { orderId } = await startCheckout(student, course.id);
    await postWebhook(capturedEvent(orderId, paymentId()));
    const list = await student.agent.get("/api/learn/enrollments");
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ source: "PURCHASE", course: { id: course.id } });
  });

  it("free enrollment is unchanged", async () => {
    const free = await publishedCourse({ priceCents: 0 });
    const student = await registerUser("STUDENT");
    await enroll(student, free.course.id);
    expect((await prisma.enrollment.findFirstOrThrow({ where: { courseId: free.course.id } })).source).toBe("FREE");
  });
});
