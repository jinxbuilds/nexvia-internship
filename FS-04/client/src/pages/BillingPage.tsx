import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { billingApi, keys } from "../api/endpoints";
import type { BillingOverview, PlanInfo, SubscriptionStatus, Usage } from "../api/types";
import { ApiErrorBanner } from "../components/ApiErrorBanner";
import { Badge, Banner, Button, ErrorState, formatDate, Modal, PageHeader, Spinner } from "../components/ui";
import { openRazorpayCheckout } from "../lib/razorpay";
import { redirectTo } from "../lib/redirect";
import { useWorkspace } from "../workspace/WorkspaceContext";

/** Seeded demo workspaces that start above the Free plan's limits on purpose (see prisma/seed.ts). */
const DEMO_OVER_LIMIT_SLUGS: readonly string[] = ["acme-demo"];

/** After a hosted checkout (Stripe), the plan changes only once the webhook arrives; poll for this long. */
const ACTIVATION_POLL_MS = 2000;
const ACTIVATION_TIMEOUT_MS = 60_000;

const STATUS_LABEL: Record<SubscriptionStatus, { text: string; className: string }> = {
  active: { text: "Active", className: "bg-emerald-100 text-emerald-800" },
  trialing: { text: "Trial", className: "bg-emerald-100 text-emerald-800" },
  past_due: { text: "Payment past due", className: "bg-amber-100 text-amber-800" },
  unpaid: { text: "Unpaid", className: "bg-red-100 text-red-800" },
  incomplete: { text: "Awaiting payment", className: "bg-slate-100 text-slate-700" },
  incomplete_expired: { text: "Expired", className: "bg-slate-100 text-slate-700" },
  canceled: { text: "Canceled", className: "bg-slate-100 text-slate-700" },
  paused: { text: "Paused", className: "bg-slate-100 text-slate-700" },
};

/** Test cards the demo note points to, per provider (from the providers' test-mode docs). */
const TEST_CARD: Record<BillingOverview["provider"], string> = {
  razorpay: "4718 6091 0820 4366 (Razorpay's test card for subscriptions; any future expiry date and any CVV, then choose Success on the test bank page)",
  stripe: "4242 4242 4242 4242 (any future expiry date and any CVC)",
};

function formatPrice(price: PlanInfo["price"]) {
  if (price.amount === 0) return "Free";
  const amount = new Intl.NumberFormat(price.currency === "INR" ? "en-IN" : "en-US", {
    style: "currency",
    currency: price.currency,
    maximumFractionDigits: 0,
  }).format(price.amount);
  return `${amount} / month`;
}

function UsageRow({ label, usage }: { label: string; usage: Usage }) {
  const pct = usage.limit === null ? 0 : Math.min(100, Math.round((usage.current / usage.limit) * 100));
  const bar = usage.overLimit ? "bg-red-500" : usage.atLimit ? "bg-amber-500" : "bg-indigo-500";
  return (
    <div>
      <div className="flex justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className={usage.overLimit ? "font-medium text-red-700" : "text-slate-600"}>
          {usage.current} / {usage.limit ?? "unlimited"}
        </span>
      </div>
      {usage.limit !== null && (
        <div
          className="mt-1 h-2 rounded bg-slate-100"
          role="progressbar"
          aria-label={`${label} used`}
          aria-valuenow={usage.current}
          aria-valuemin={0}
          aria-valuemax={usage.limit}
        >
          <div className={`h-2 rounded ${bar}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

function LimitNotice({ data, slug }: { data: BillingOverview; slug: string }) {
  const { projects, members } = data.usage;
  const over = [projects.overLimit && "projects", members.overLimit && "members"].filter(Boolean);
  const full = [projects.atLimit && !projects.overLimit && "projects", members.atLimit && !members.overLimit && "members"].filter(Boolean);
  if (over.length === 0 && full.length === 0) return null;
  const planName = data.plans[data.plan].name;

  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" aria-label="Plan limits">
      {over.length > 0 && (
        <p>
          This workspace has more {over.join(" and ")} than the {planName} plan allows. Nothing has been removed, but no
          new {over.join(" or ")} can be added until it is back under the limit or upgraded.
        </p>
      )}
      {full.length > 0 && <p>The {planName} plan limit for {full.join(" and ")} is reached; adding more needs an upgrade.</p>}
      {DEMO_OVER_LIMIT_SLUGS.includes(slug) && (
        <p className="mt-2">
          <strong>Demo note:</strong> {slug} is intentionally over the Free plan limit to demonstrate enforcement. To try
          creating a project, upgrade to Pro with the test card {TEST_CARD[data.provider]}; no real payment is taken. Or
          create a new workspace, which starts empty on the Free plan.
        </p>
      )}
    </div>
  );
}

type Notice = { tone: "info" | "error"; text: string } | null;

export function BillingPage() {
  const { slug, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const checkoutResult = params.get("checkout");
  const [waitingSince] = useState(() => (checkoutResult === "success" ? Date.now() : null));
  const [timedOut, setTimedOut] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const overview = useQuery({
    queryKey: keys.billing(slug),
    queryFn: () => billingApi.overview(slug),
    // Back from a hosted checkout: poll until the provider's webhook has switched the plan.
    refetchInterval: (query) =>
      waitingSince !== null && query.state.data?.plan !== "PRO" && Date.now() - waitingSince < ACTIVATION_TIMEOUT_MS
        ? ACTIVATION_POLL_MS
        : false,
  });

  useEffect(() => {
    if (waitingSince === null) return;
    const timer = setTimeout(() => setTimedOut(true), ACTIVATION_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [waitingSince]);

  const applyOverview = (data: BillingOverview) => queryClient.setQueryData(keys.billing(slug), data);

  const confirm = useMutation({
    mutationFn: (payment: Parameters<typeof billingApi.confirm>[1]) => billingApi.confirm(slug, payment),
    onSuccess: (data) => {
      applyOverview(data);
      setNotice({ tone: "info", text: data.plan === "PRO" ? "Payment received. This workspace is now on Pro." : "Payment received. Activating Pro…" });
      if (data.plan !== "PRO") void overview.refetch();
    },
  });

  const checkout = useMutation({
    mutationFn: async () => {
      setNotice(null);
      const start = await billingApi.checkout(slug);
      if (start.kind === "redirect") {
        redirectTo(start.url);
        return;
      }
      const outcome = await openRazorpayCheckout(start);
      if (outcome.status === "paid") confirm.mutate(outcome.payment);
      else if (outcome.status === "dismissed") setNotice({ tone: "info", text: "Payment window closed. Nothing was charged." });
      else setNotice({ tone: "error", text: `Payment failed: ${outcome.reason}. Nothing was charged.` });
    },
  });

  const portal = useMutation({ mutationFn: () => billingApi.portal(slug), onSuccess: ({ url }) => redirectTo(url) });

  const cancel = useMutation({
    mutationFn: () => billingApi.cancel(slug),
    onSuccess: (data) => {
      applyOverview(data);
      setConfirmingCancel(false);
      setNotice({ tone: "info", text: "Cancellation scheduled. Pro stays active until the end of the billing cycle." });
    },
  });

  const data = overview.data;
  const canManage = can("billing:manage");
  const actionError = checkout.error ?? confirm.error ?? portal.error;
  const activated = checkoutResult === "success" && data?.plan === "PRO";
  const stillWaiting = checkoutResult === "success" && data !== undefined && data.plan !== "PRO";
  const busy = checkout.isPending || confirm.isPending;

  const dismissResult = () => {
    params.delete("checkout");
    setParams(params, { replace: true });
  };

  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Billing" />
      {overview.isPending && <Spinner />}
      {overview.error && <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />}

      {notice && (
        <Banner tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.text}
        </Banner>
      )}
      {activated && (
        <Banner tone="info" onDismiss={dismissResult}>
          Payment received. This workspace is now on Pro.
        </Banner>
      )}
      {stillWaiting && !timedOut && <Banner tone="info">Payment received. Activating Pro… (waiting for confirmation)</Banner>}
      {stillWaiting && timedOut && (
        <Banner onDismiss={dismissResult}>
          The payment provider has not confirmed the subscription yet. Reload this page in a minute; if it stays on Free,
          check the webhook deliveries.
        </Banner>
      )}
      {checkoutResult === "cancelled" && (
        <Banner tone="info" onDismiss={dismissResult}>
          Checkout was cancelled. Nothing was charged.
        </Banner>
      )}
      {actionError != null && <ApiErrorBanner error={actionError} />}

      {data && (
        <>
          <section className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm text-slate-500">Current plan</p>
                <p className="flex items-center gap-2 text-xl font-semibold">
                  {data.plans[data.plan].name}
                  {data.status && <Badge className={STATUS_LABEL[data.status].className}>{STATUS_LABEL[data.status].text}</Badge>}
                </p>
                {data.plan === "PRO" && data.currentPeriodEnd && (
                  <p className="mt-1 text-sm text-slate-600">
                    {data.cancelAtPeriodEnd
                      ? `Cancels on ${formatDate(data.currentPeriodEnd)}; the workspace returns to Free then.`
                      : `Renews on ${formatDate(data.currentPeriodEnd)}.`}
                  </p>
                )}
                {data.plan === "PRO" && data.cancelAtPeriodEnd && !data.currentPeriodEnd && (
                  <p className="mt-1 text-sm text-slate-600">Cancels at the end of the billing cycle; the workspace returns to Free then.</p>
                )}
              </div>
              {canManage && data.billingConfigured && (
                <div className="flex flex-wrap gap-2">
                  {data.plan === "FREE" && (
                    <Button onClick={() => checkout.mutate()} disabled={busy}>
                      {busy ? "Opening checkout…" : `Upgrade to Pro · ${formatPrice(data.plans.PRO.price)}`}
                    </Button>
                  )}
                  {data.canOpenPortal && (
                    <Button variant="secondary" onClick={() => portal.mutate()} disabled={portal.isPending || portal.isSuccess}>
                      {portal.isPending || portal.isSuccess ? "Opening…" : "Manage billing"}
                    </Button>
                  )}
                  {data.canCancel && (
                    <Button variant="secondary" onClick={() => setConfirmingCancel(true)}>
                      Cancel at end of billing cycle
                    </Button>
                  )}
                </div>
              )}
            </div>

            {data.status === "past_due" && (
              <div className="mt-3">
                <Banner>
                  The last payment failed. The payment provider will retry it; Pro stays active meanwhile.
                  {canManage ? "" : " Ask the workspace owner to check the payment method."}
                </Banner>
              </div>
            )}
            {!data.billingConfigured && <p className="mt-3 text-sm text-slate-500">Billing is not configured on this server.</p>}
            {!canManage && <p className="mt-3 text-sm text-slate-500">Only the workspace owner can change the plan or manage billing.</p>}
            <p className="mt-3 text-xs text-slate-500">
              Payments by {data.provider === "razorpay" ? "Razorpay" : "Stripe"} in test mode: no real payments are taken.
            </p>
          </section>

          <section className="space-y-3 rounded-lg bg-white p-4 ring-1 ring-slate-200">
            <h2 className="font-medium">Usage</h2>
            <UsageRow label="Projects" usage={data.usage.projects} />
            <UsageRow label="Members" usage={data.usage.members} />
            <LimitNotice data={data} slug={slug} />
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            {(["FREE", "PRO"] as const).map((plan) => {
              const info = data.plans[plan];
              return (
                <div key={plan} className={`rounded-lg bg-white p-4 ring-1 ${plan === data.plan ? "ring-2 ring-indigo-500" : "ring-slate-200"}`}>
                  <p className="font-medium">
                    {info.name} {plan === data.plan && <span className="text-xs text-indigo-600">(current)</span>}
                  </p>
                  <p className="text-sm text-slate-600">{formatPrice(info.price)}</p>
                  <ul className="mt-2 text-sm text-slate-700">
                    <li>{info.limits.maxProjects === null ? "Unlimited projects" : `Up to ${info.limits.maxProjects} projects`}</li>
                    <li>{info.limits.maxMembers === null ? "Unlimited members" : `Up to ${info.limits.maxMembers} members`}</li>
                  </ul>
                </div>
              );
            })}
          </section>
        </>
      )}

      {confirmingCancel && data && (
        <Modal title="Cancel Pro?" onClose={() => setConfirmingCancel(false)}>
          <div className="space-y-4 text-sm">
            <p>
              Pro stays active until the end of the current billing cycle
              {data.currentPeriodEnd ? ` (${formatDate(data.currentPeriodEnd)})` : ""}, then the workspace returns to Free. No
              data is deleted, but projects and members above the Free limits can no longer be added.
            </p>
            {cancel.error != null && <ApiErrorBanner error={cancel.error} />}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setConfirmingCancel(false)}>
                Keep Pro
              </Button>
              <Button onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                {cancel.isPending ? "Cancelling…" : "Cancel at end of cycle"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
