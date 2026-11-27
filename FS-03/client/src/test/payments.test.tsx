import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutStart } from "../api/types";
import { openRazorpayCheckout } from "../lib/razorpay";
import { server } from "./server";
import { apiError, courseDetail, makeUser, renderApp, signedInAs } from "./utils";

vi.mock("../lib/razorpay", () => ({ openRazorpayCheckout: vi.fn() }));
const openCheckout = vi.mocked(openRazorpayCheckout);

const SLUG = "intro-to-typescript";
const order: CheckoutStart = {
  keyId: "rzp_test_abc",
  orderId: "order_123",
  amount: 49900,
  currency: "INR",
  name: "FS-03 Learn",
  description: "Intro to TypeScript",
  prefill: { name: "Sam Student", email: "student@example.test" },
};

function setup() {
  signedInAs(makeUser("STUDENT"));
  const calls = { enroll: 0, checkout: 0, confirm: [] as unknown[] };
  server.use(
    http.get(`/api/courses/${SLUG}`, () =>
      HttpResponse.json(courseDetail({ priceCents: 49900, currency: "inr", viewer: { enrolled: false, isInstructor: false } })),
    ),
    http.post("/api/courses/c-1/enroll", () => {
      calls.enroll += 1;
      return HttpResponse.json({ id: "e-1" }, { status: 201 });
    }),
    http.post("/api/courses/c-1/checkout", () => {
      calls.checkout += 1;
      return HttpResponse.json(order, { status: 201 });
    }),
    http.post("/api/courses/c-1/checkout/confirm", async ({ request }) => {
      calls.confirm.push(await request.json());
      return HttpResponse.json({ enrolled: true, courseId: "c-1" });
    }),
    http.get("/api/learn/courses/c-1", () =>
      HttpResponse.json({
        id: "c-1",
        slug: SLUG,
        title: "Intro to TypeScript",
        status: "PUBLISHED",
        instructor: { id: "u-instructor", name: "Ivy Instructor" },
        viewer: "ENROLLED",
        sections: [],
        progress: null,
      }),
    ),
  );
  return calls;
}

beforeEach(() => openCheckout.mockReset());

describe("buying a paid course", () => {
  it("shows the price in rupees on the buy button, not a disabled enroll button", async () => {
    const calls = setup();
    renderApp(`/courses/${SLUG}`);
    expect(await screen.findByRole("button", { name: "Buy for ₹499.00" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Enroll" })).not.toBeInTheDocument();
    expect(calls.enroll).toBe(0);
  });

  it("opens Checkout for the order, sends the signed result to the server and opens the course", async () => {
    const calls = setup();
    openCheckout.mockResolvedValue({ status: "paid", payment: { orderId: "order_123", paymentId: "pay_1", signature: "sig_1" } });
    const user = userEvent.setup();
    const { router } = renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Buy for ₹499.00" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/learn/c-1"));
    expect(openCheckout).toHaveBeenCalledWith(order);
    expect(calls.confirm).toEqual([{ orderId: "order_123", paymentId: "pay_1", signature: "sig_1" }]);
    expect(calls.enroll).toBe(0);
  });

  it("charges nothing and sends nothing when the window is closed", async () => {
    const calls = setup();
    openCheckout.mockResolvedValue({ status: "dismissed" });
    const user = userEvent.setup();
    renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Buy for ₹499.00" }));
    expect(await screen.findByText("Payment window closed. Nothing was charged.")).toBeInTheDocument();
    expect(calls.confirm).toHaveLength(0);
  });

  it("reports a failed payment", async () => {
    setup();
    openCheckout.mockResolvedValue({ status: "failed", reason: "Card declined" });
    const user = userEvent.setup();
    renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Buy for ₹499.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Payment failed: Card declined. Nothing was charged.");
  });

  it("shows the server's error when the signature does not verify", async () => {
    setup();
    openCheckout.mockResolvedValue({ status: "paid", payment: { orderId: "order_123", paymentId: "pay_1", signature: "bad" } });
    server.use(
      http.post("/api/courses/c-1/checkout/confirm", () =>
        HttpResponse.json(apiError("INVALID_PAYMENT_SIGNATURE", "The payment signature does not verify"), { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    const { router } = renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Buy for ₹499.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The payment signature does not verify");
    expect(router.state.location.pathname).toBe(`/courses/${SLUG}`);
  });

  it("shows the server's error when the order cannot be created", async () => {
    setup();
    server.use(
      http.post("/api/courses/c-1/checkout", () =>
        HttpResponse.json(apiError("PAYMENTS_NOT_CONFIGURED", "Payments are not configured on this server"), { status: 503 }),
      ),
    );
    const user = userEvent.setup();
    renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Buy for ₹499.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Payments are not configured on this server");
    expect(openCheckout).not.toHaveBeenCalled();
  });
});
