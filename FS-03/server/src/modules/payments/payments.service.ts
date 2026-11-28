import { randomUUID } from "node:crypto";
import { env } from "../../config/env.js";
import { Prisma, type PaymentStatus } from "../../generated/prisma/client.js";
import { badRequest, conflict, notFound, serviceUnavailable } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma, type Db } from "../../lib/prisma.js";
import type { AuthUser } from "../../types/express.js";
import { checkoutSignatureValid, ordersApi, PAYMENT_APP_TAG, paymentsConfigured } from "./razorpay.js";

/** Share of every sale the platform keeps; the rest is the instructor's. */
export const PLATFORM_FEE_PERCENT = 20;
/** Razorpay's minimum order is 1.00 (100 paise). */
const MIN_AMOUNT = 100;

/** Splits a sale in whole paise: the fee is rounded to the nearest paise and the instructor gets the remainder, so the parts always add up. */
export function splitAmount(amountCents: number, feePercent = PLATFORM_FEE_PERCENT) {
  const platformFeeCents = Math.round((amountCents * feePercent) / 100);
  return { platformFeeCents, instructorShareCents: amountCents - platformFeeCents };
}

/** Creates the Razorpay order for a paid course and remembers it, so the payment can be matched and verified later. */
export async function startCheckout(courseId: string, user: AuthUser) {
  if (!paymentsConfigured()) throw serviceUnavailable("Payments are not configured on this server", "PAYMENTS_NOT_CONFIGURED");
  const course = await prisma.course.findFirst({ where: { id: courseId, status: "PUBLISHED", archivedAt: null } });
  if (!course) throw notFound("Course");
  if (course.priceCents === 0) throw conflict("This course is free; enroll directly", "COURSE_IS_FREE");
  if (course.priceCents < MIN_AMOUNT) throw conflict("This course's price is below the payment minimum", "PRICE_TOO_LOW");
  const enrolled = await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: user.id, courseId } }, select: { id: true } });
  if (enrolled) throw conflict("You are already enrolled in this course", "ALREADY_ENROLLED");

  const currency = course.currency.toUpperCase();
  const order = await ordersApi().createOrder({
    amount: course.priceCents,
    currency,
    receipt: `fs03_${randomUUID().replaceAll("-", "").slice(0, 24)}`,
    notes: { app: PAYMENT_APP_TAG, courseId: course.id, userId: user.id },
  });
  if (order.amount !== course.priceCents || order.currency !== currency) {
    throw new Error("Razorpay created an order that differs from the course price");
  }
  await prisma.payment.create({
    data: {
      userId: user.id,
      courseId: course.id,
      instructorId: course.instructorId,
      providerOrderId: order.id,
      amountCents: course.priceCents,
      currency: course.currency,
      ...splitAmount(course.priceCents),
    },
  });
  return {
    keyId: env.RAZORPAY_KEY_ID!,
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    name: "FS-03 Learn",
    description: course.title,
    prefill: { name: user.name, email: user.email },
  };
}

export interface SettleResult {
  /** True when this call moved the payment from CREATED to PAID. */
  settled: boolean;
  status: PaymentStatus;
}

/**
 * Marks the order's payment PAID and enrolls the student, once. The conditional update is the
 * guard: the checkout confirmation and the webhook race to settle the same order, exactly one of
 * them changes the row, and the other finds it already PAID. Enrolling is an upsert, so it is
 * safe either way.
 */
export async function settleOrder(tx: Db, input: { orderId: string; paymentId: string }): Promise<SettleResult | null> {
  const payment = await tx.payment.findUnique({ where: { providerOrderId: input.orderId } });
  if (!payment) return null;
  const { count } = await tx.payment.updateMany({
    where: { id: payment.id, status: "CREATED" },
    data: { status: "PAID", providerPaymentId: input.paymentId, paidAt: new Date() },
  });
  await tx.enrollment.upsert({
    where: { userId_courseId: { userId: payment.userId, courseId: payment.courseId } },
    create: { userId: payment.userId, courseId: payment.courseId, source: "PURCHASE" },
    update: {},
  });
  // The instructor's share enters the payout ledger with the payment (a repeat is a no-op).
  await tx.payout.upsert({
    where: { paymentId: payment.id },
    create: { paymentId: payment.id, instructorId: payment.instructorId, amountCents: payment.instructorShareCents },
    update: {},
  });
  return { settled: count === 1, status: "PAID" };
}

/**
 * The browser reports a finished Checkout with a signature; only a payment signed by Razorpay
 * with our key secret counts. The order must be the caller's own, for this course.
 */
export async function confirmCheckout(
  courseId: string,
  user: AuthUser,
  input: { orderId: string; paymentId: string; signature: string },
) {
  if (!checkoutSignatureValid(input.orderId, input.paymentId, input.signature)) {
    throw badRequest("The payment signature does not verify", undefined, "INVALID_PAYMENT_SIGNATURE");
  }
  const payment = await prisma.payment.findUnique({ where: { providerOrderId: input.orderId } });
  if (!payment || payment.userId !== user.id || payment.courseId !== courseId) throw notFound("Order");

  const result = await prisma.$transaction((tx) => settleOrder(tx, input));
  if (result?.settled) logger.info({ orderId: input.orderId, courseId }, "course purchase confirmed from checkout");
  return { enrolled: true, courseId };
}

interface RazorpayWebhookBody {
  event?: string;
  payload?: {
    payment?: { entity?: { id: string; order_id?: string | null; amount?: number; currency?: string; notes?: unknown } };
    order?: { entity?: { id: string; amount?: number; currency?: string; notes?: unknown } };
  };
}

/** Events that carry a finished payment of an order. */
export const HANDLED_PAYMENT_EVENTS = ["payment.captured", "order.paid"] as const;

const notesTag = (notes: unknown): unknown =>
  notes && typeof notes === "object" && !Array.isArray(notes) ? (notes as Record<string, unknown>).app : undefined;

export type WebhookOutcome = { received: true; duplicate?: true; ignored?: string };

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * Applies a webhook whose signature has been verified. Anything that is not a finished FS-03
 * payment is acknowledged with 200 and not applied: other apps share the Razorpay account, and
 * a non-2xx answer would only make Razorpay retry them.
 */
export async function applyWebhook(eventId: string, body: RazorpayWebhookBody): Promise<WebhookOutcome> {
  const type = body.event ?? "unknown";
  if (!(HANDLED_PAYMENT_EVENTS as readonly string[]).includes(type)) return { received: true, ignored: "unhandled event type" };

  const payment = body.payload?.payment?.entity;
  const order = body.payload?.order?.entity;
  // The tag is set on our orders (Razorpay copies order notes onto the payments of the order).
  const tag = notesTag(order?.notes) ?? notesTag(payment?.notes);
  if (tag !== PAYMENT_APP_TAG) {
    logger.info({ eventId, type, app: typeof tag === "string" ? tag : null }, "ignoring a Razorpay event that does not belong to FS-03");
    return { received: true, ignored: "not an fs03 event" };
  }
  const orderId = order?.id ?? payment?.order_id ?? null;
  if (!orderId || !payment?.id) {
    logger.warn({ eventId, type }, "fs03 payment event without an order or payment id; ignored");
    return { received: true, ignored: "incomplete event" };
  }

  if (await prisma.processedPaymentEvent.findUnique({ where: { eventId }, select: { eventId: true } })) {
    return { received: true, duplicate: true };
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const stored = await tx.payment.findUnique({ where: { providerOrderId: orderId } });
      if (!stored) {
        logger.warn({ eventId, orderId }, "payment event for an unknown fs03 order; ignored");
        return { received: true as const, ignored: "unknown order" };
      }
      // What was paid must be what was ordered; otherwise nothing is granted.
      const paidAmount = payment.amount ?? order?.amount;
      const paidCurrency = (payment.currency ?? order?.currency)?.toLowerCase();
      if (paidAmount !== stored.amountCents || paidCurrency !== stored.currency.toLowerCase()) {
        logger.error({ eventId, orderId, paidAmount, paidCurrency }, "paid amount differs from the order; not applied");
        return { received: true as const, ignored: "amount mismatch" };
      }
      await tx.processedPaymentEvent.create({ data: { eventId, type } });
      await settleOrder(tx, { orderId, paymentId: payment.id });
      return { received: true as const };
    });
  } catch (err) {
    if (isUniqueViolation(err)) return { received: true, duplicate: true };
    throw err;
  }
}
