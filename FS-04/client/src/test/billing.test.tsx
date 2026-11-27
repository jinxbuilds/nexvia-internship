import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BillingOverview, Role } from "../api/types";
import { openRazorpayCheckout } from "../lib/razorpay";
import { redirectTo } from "../lib/redirect";
import { server } from "./server";
import { apiError, me, PROJECT, renderApp, SLUG, workspace } from "./utils";

vi.mock("../lib/redirect", () => ({ redirectTo: vi.fn() }));
vi.mock("../lib/razorpay", () => ({ openRazorpayCheckout: vi.fn() }));

const API = `/api/w/${SLUG}`;
const PLANS: BillingOverview["plans"] = {
  FREE: { name: "Free", price: { amount: 0, currency: "INR" }, limits: { maxProjects: 2, maxMembers: 5 } },
  PRO: { name: "Pro", price: { amount: 999, currency: "INR" }, limits: { maxProjects: null, maxMembers: 50 } },
};

function overview(extra: Partial<BillingOverview> = {}): BillingOverview {
  return {
    provider: "razorpay",
    plan: "FREE",
    status: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    billingConfigured: true,
    canOpenPortal: false,
    canCancel: false,
    usage: {
      projects: { current: 1, limit: 2, overLimit: false, atLimit: false },
      members: { current: 3, limit: 5, overLimit: false, atLimit: false },
    },
    plans: PLANS,
    ...extra,
  };
}

const PRO: Partial<BillingOverview> = {
  plan: "PRO",
  status: "active",
  currentPeriodEnd: "2026-12-25T00:00:00.000Z",
  canCancel: true,
  usage: {
    projects: { current: 3, limit: null, overLimit: false, atLimit: false },
    members: { current: 6, limit: 50, overLimit: false, atLimit: false },
  },
};

const RAZORPAY_START = {
  kind: "razorpay" as const,
  keyId: "rzp_test_Client",
  subscriptionId: "sub_Client1",
  name: "FS-04",
  description: "Pro plan for Acme (test mode)",
  prefill: { name: "Ada Lovelace", email: "ada@example.test" },
};
const PAYMENT = { paymentId: "pay_Client1", subscriptionId: "sub_Client1", signature: "a".repeat(64) };

function setup(role: Role, responses: BillingOverview[], opts: { slug?: string; checkout?: object; confirm?: () => Response } = {}) {
  const slug = opts.slug ?? SLUG;
  const api = `/api/w/${slug}`;
  let calls = 0;
  const posts: { path: string; body: unknown }[] = [];
  const record = async (path: string, request: Request) => {
    const text = await request.text();
    posts.push({ path, body: text ? JSON.parse(text) : null });
  };
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: me() })),
    http.get(api, () => HttpResponse.json({ ...workspace(role), slug })),
    http.get(`${api}/projects`, () => HttpResponse.json({ data: [PROJECT] })),
    http.get(`${api}/billing`, () => HttpResponse.json(responses[Math.min(calls++, responses.length - 1)])),
    http.post(`${api}/billing/checkout`, async ({ request }) => {
      await record("checkout", request);
      return HttpResponse.json(opts.checkout ?? RAZORPAY_START);
    }),
    http.post(`${api}/billing/checkout/confirm`, async ({ request }) => {
      await record("confirm", request);
      return opts.confirm ? opts.confirm() : HttpResponse.json(overview(PRO));
    }),
    http.post(`${api}/billing/cancel`, async ({ request }) => {
      await record("cancel", request);
      return HttpResponse.json(overview({ ...PRO, cancelAtPeriodEnd: true, canCancel: false }));
    }),
    http.post(`${api}/billing/portal`, async ({ request }) => {
      await record("portal", request);
      return HttpResponse.json({ url: "https://billing.stripe.com/p/session/test_1" });
    }),
  );
  return { posts, calls: () => calls };
}

afterEach(() => vi.clearAllMocks());

describe("billing page (Razorpay)", () => {
  it("shows the Free plan with usage and INR prices", async () => {
    setup("OWNER", [overview()]);
    renderApp(`/w/${SLUG}/settings/billing`);
    expect(await screen.findByText("Current plan")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Projects used" })).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Upgrade to Pro · ₹999 \/ month/ })).toBeInTheDocument();
    expect(screen.getByText(/Payments by Razorpay in test mode/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Manage billing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel at end/ })).not.toBeInTheDocument();
  });

  it("opens Razorpay Checkout, sends the signed payment to the server and shows Pro", async () => {
    vi.mocked(openRazorpayCheckout).mockResolvedValue({ status: "paid", payment: PAYMENT });
    const { posts } = setup("OWNER", [overview()]);
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/billing`);

    await user.click(await screen.findByRole("button", { name: /Upgrade to Pro/ }));
    expect(await screen.findByText("Payment received. This workspace is now on Pro.")).toBeInTheDocument();
    expect(openRazorpayCheckout).toHaveBeenCalledWith(RAZORPAY_START);
    expect(posts).toEqual([
      { path: "checkout", body: {} },
      { path: "confirm", body: PAYMENT },
    ]);
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel at end of billing cycle" })).toBeInTheDocument();
    expect(redirectTo).not.toHaveBeenCalled();
  });

  it("says nothing was charged when the payment window is closed", async () => {
    vi.mocked(openRazorpayCheckout).mockResolvedValue({ status: "dismissed" });
    const { posts } = setup("OWNER", [overview()]);
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/billing`);
    await user.click(await screen.findByRole("button", { name: /Upgrade to Pro/ }));
    expect(await screen.findByText("Payment window closed. Nothing was charged.")).toBeInTheDocument();
    expect(posts.map((p) => p.path)).toEqual(["checkout"]);
  });

  it("reports a failed payment", async () => {
    vi.mocked(openRazorpayCheckout).mockResolvedValue({ status: "failed", reason: "Your card was declined" });
    setup("OWNER", [overview()]);
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/billing`);
    await user.click(await screen.findByRole("button", { name: /Upgrade to Pro/ }));
    expect(await screen.findByText("Payment failed: Your card was declined. Nothing was charged.")).toBeInTheDocument();
  });

  it("shows the server's answer when the payment signature is rejected", async () => {
    vi.mocked(openRazorpayCheckout).mockResolvedValue({ status: "paid", payment: PAYMENT });
    setup("OWNER", [overview()], {
      confirm: () => HttpResponse.json(apiError("BAD_REQUEST", "The payment signature does not verify"), { status: 400 }),
    });
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/billing`);
    await user.click(await screen.findByRole("button", { name: /Upgrade to Pro/ }));
    expect(await screen.findByText("The payment signature does not verify")).toBeInTheDocument();
    expect(screen.queryByText(/now on Pro/)).not.toBeInTheDocument();
  });

  it("cancels at the end of the billing cycle after confirmation", async () => {
    const { posts } = setup("OWNER", [overview(PRO)]);
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/billing`);
    expect(await screen.findByText(/Renews on/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel at end of billing cycle" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel Pro?" });
    await user.click(within(dialog).getByRole("button", { name: "Keep Pro" }));
    expect(posts).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Cancel at end of billing cycle" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Cancel Pro?" })).getByRole("button", { name: "Cancel at end of cycle" }));
    expect(await screen.findByText(/Cancels on .*returns to Free then/)).toBeInTheDocument();
    expect(screen.getByText(/Cancellation scheduled/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel at end of billing cycle" })).not.toBeInTheDocument();
    expect(posts.map((p) => p.path)).toEqual(["cancel"]);
  });

  it("warns about a past_due payment", async () => {
    setup("OWNER", [overview({ ...PRO, status: "past_due" })]);
    renderApp(`/w/${SLUG}/settings/billing`);
    expect(await screen.findByText("Payment past due")).toBeInTheDocument();
    expect(screen.getByText(/The last payment failed/)).toBeInTheDocument();
  });

  it("shows plan and usage to non-owners without any billing actions", async () => {
    const { posts } = setup("ADMIN", [overview(PRO)]);
    renderApp(`/w/${SLUG}/settings/billing`);
    expect(await screen.findByText("Only the workspace owner can change the plan or manage billing.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Upgrade/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Cancel at end/ })).not.toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it("explains an over-limit workspace, with the demo note and Razorpay test card on the seeded workspace", async () => {
    const over = overview({
      usage: {
        projects: { current: 2, limit: 2, overLimit: false, atLimit: true },
        members: { current: 6, limit: 5, overLimit: true, atLimit: true },
      },
    });
    setup("OWNER", [over], { slug: "acme-demo" });
    renderApp(`/w/acme-demo/settings/billing`);
    const notice = await screen.findByRole("status", { name: "Plan limits" });
    expect(within(notice).getByText(/more members than the Free plan allows. Nothing has been removed/)).toBeInTheDocument();
    expect(within(notice).getByText(/limit for projects is reached/)).toBeInTheDocument();
    expect(within(notice).getByText(/intentionally over the Free plan limit/)).toBeInTheDocument();
    expect(within(notice).getByText(/4718 6091 0820 4366/)).toBeInTheDocument();
    expect(within(notice).getByText(/create a new workspace/)).toBeInTheDocument();
  });

  it("shows no demo note on other workspaces", async () => {
    setup("OWNER", [overview({ usage: { projects: { current: 2, limit: 2, overLimit: false, atLimit: true }, members: { current: 1, limit: 5, overLimit: false, atLimit: false } } })]);
    renderApp(`/w/${SLUG}/settings/billing`);
    const notice = await screen.findByRole("status", { name: "Plan limits" });
    expect(within(notice).queryByText(/Demo note/)).not.toBeInTheDocument();
  });
});

describe("billing page (Stripe provider)", () => {
  const stripePlans: BillingOverview["plans"] = {
    FREE: { ...PLANS.FREE, price: { amount: 0, currency: "USD" } },
    PRO: { ...PLANS.PRO, price: { amount: 12, currency: "USD" } },
  };

  it("redirects to the hosted checkout and opens the portal", async () => {
    const { posts } = setup("OWNER", [overview({ provider: "stripe", plans: stripePlans })], {
      checkout: { kind: "redirect", url: "https://checkout.stripe.com/c/pay/cs_test_1" },
    });
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/billing`);
    await user.click(await screen.findByRole("button", { name: /Upgrade to Pro · \$12 \/ month/ }));
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_1"));
    expect(openRazorpayCheckout).not.toHaveBeenCalled();
    expect(posts.map((p) => p.path)).toEqual(["checkout"]);
  });

  it("polls after a hosted checkout until the webhook has switched the plan", async () => {
    const free = overview({ provider: "stripe", plans: stripePlans });
    const { calls } = setup("OWNER", [free, free, overview({ ...PRO, provider: "stripe", plans: stripePlans, canOpenPortal: true })]);
    renderApp(`/w/${SLUG}/settings/billing?checkout=success`);
    expect(await screen.findByText(/Activating Pro/)).toBeInTheDocument();
    expect(await screen.findByText("Payment received. This workspace is now on Pro.", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(calls()).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole("button", { name: "Manage billing" })).toBeInTheDocument();
  });
});

describe("plan limit errors", () => {
  it("shows the 402 message with a link to the billing page when creating a project", async () => {
    setup("OWNER", [overview()]);
    server.use(
      http.post(`${API}/projects`, () =>
        HttpResponse.json(
          {
            error: {
              code: "PLAN_LIMIT_REACHED",
              message: "The Free plan allows 2 projects; this workspace has 2. Upgrade to Pro to add more.",
              details: { resource: "projects", limit: 2, current: 2, plan: "FREE", upgradePath: `/w/${SLUG}/settings/billing` },
            },
          },
          { status: 402 },
        ),
      ),
    );
    const user = userEvent.setup();
    const { router } = renderApp(`/w/${SLUG}`);
    await user.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await user.type(within(dialog).getByLabelText("Name"), "Third");
    await user.type(within(dialog).getByLabelText("Key"), "THR");
    await user.click(within(dialog).getByRole("button", { name: "Create project" }));

    expect(await within(dialog).findByText(/The Free plan allows 2 projects/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("link", { name: "See plans and usage" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/w/${SLUG}/settings/billing`));
  });
});
