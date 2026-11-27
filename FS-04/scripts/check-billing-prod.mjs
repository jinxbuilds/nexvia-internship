// Production check of FS-04 billing (Razorpay test mode) and plan limits.
//   node scripts/check-billing-prod.mjs [origin]   (default https://nexvia-fs04-jinx.vercel.app)
// Registers throwaway @example.test users, works in a throwaway workspace and deletes it at the end.
// The webhook checks go straight to the Azure API (as Razorpay does) and are signed with
// RAZORPAY_WEBHOOK_SECRET from FS-04/.env.production.local; the Razorpay subscription the check
// creates is cancelled at the end with the keys in that file. Prints statuses only, never secrets.
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const API = process.argv[2] ?? "https://nexvia-fs04-jinx.vercel.app";
const AZURE_API = "https://ca-fs04-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io";
const env = Object.fromEntries(
  readFileSync(new URL("../.env.production.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`);
};

function client(base = API) {
  let cookie = "";
  return async (path, { method = "GET", body, headers = {}, raw } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { ...(body || raw ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
      redirect: "manual",
    });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json };
  };
}

const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function user(name) {
  const call = client();
  const email = `billing-check.${name}.${stamp}@example.test`;
  const reg = await call("/api/auth/register", { method: "POST", body: { email, name: `Billing ${name}`, password: randomUUID() } });
  if (reg.status !== 201) throw new Error(`register ${name}: ${reg.status}`);
  return { call, email };
}

const owner = await user("owner");
const member = await user("member");
const outsider = await user("outsider");
const slug = `billing-${stamp}`;
const W = `/api/w/${slug}`;
let subscriptionId = null;

try {
  const ws = await owner.call("/api/workspaces", { method: "POST", body: { name: "Billing check", slug } });
  check("create workspace", ws.status === 201, ws.status);

  const ov = await owner.call(`${W}/billing`);
  check(
    "overview: Razorpay, Free, configured, INR 999",
    ov.status === 200 && ov.json.provider === "razorpay" && ov.json.plan === "FREE" && ov.json.billingConfigured && ov.json.plans.PRO.price.amount === 999 && ov.json.plans.PRO.price.currency === "INR",
  );

  const p1 = await owner.call(`${W}/projects`, { method: "POST", body: { key: "ONE", name: "One" } });
  const p2 = await owner.call(`${W}/projects`, { method: "POST", body: { key: "TWO", name: "Two" } });
  const p3 = await owner.call(`${W}/projects`, { method: "POST", body: { key: "THREE", name: "Three" } });
  check("Free: projects 1 and 2 created", p1.status === 201 && p2.status === 201);
  check(
    "Free: 3rd project -> 402 PLAN_LIMIT_REACHED with upgrade link",
    p3.status === 402 && p3.json?.error?.code === "PLAN_LIMIT_REACHED" && p3.json.error.details?.upgradePath === `/w/${slug}/settings/billing`,
    p3.status,
  );

  const add = await owner.call(`${W}/members`, { method: "POST", body: { email: member.email, role: "ADMIN" } });
  check("add ADMIN member", add.status === 201, add.status);
  check("ADMIN can read billing", (await member.call(`${W}/billing`)).status === 200);
  const forbidden = await Promise.all([
    member.call(`${W}/billing/checkout`, { method: "POST", body: {} }),
    member.call(`${W}/billing/cancel`, { method: "POST", body: {} }),
    member.call(`${W}/billing/checkout/confirm`, { method: "POST", body: { paymentId: "pay_X", subscriptionId: "sub_X", signature: "0".repeat(64) } }),
  ]);
  check("non-OWNER: checkout, cancel, confirm -> 403", forbidden.every((r) => r.status === 403), forbidden.map((r) => r.status).join(","));
  check("outsider: billing -> 404", (await outsider.call(`${W}/billing`)).status === 404);

  const co = await owner.call(`${W}/billing/checkout`, { method: "POST", body: {} });
  subscriptionId = co.json?.subscriptionId ?? null;
  check(
    "OWNER checkout: Razorpay test key and a real subscription id",
    co.status === 200 && co.json.kind === "razorpay" && co.json.keyId?.startsWith("rzp_test_") && /^sub_/.test(subscriptionId ?? ""),
  );
  check("response carries no key secret", !JSON.stringify(co.json).includes(env.RAZORPAY_KEY_SECRET));
  const co2 = await owner.call(`${W}/billing/checkout`, { method: "POST", body: {} });
  check("abandoned checkout reuses the subscription", co2.json?.subscriptionId === subscriptionId);

  const forged = await owner.call(`${W}/billing/checkout/confirm`, {
    method: "POST",
    body: { paymentId: "pay_Forged123", subscriptionId, signature: "a".repeat(64) },
  });
  check("forged payment signature -> 400", forged.status === 400, forged.status);
  check("still Free after forged confirm", (await owner.call(`${W}/billing`)).json?.plan === "FREE");

  // Webhooks, straight to the Azure API like Razorpay.
  const azure = client(AZURE_API);
  const body = JSON.stringify({ entity: "event", event: "subscription.activated", payload: { subscription: { entity: { id: "sub_CheckUnknown", plan_id: "plan_x", status: "active", notes: {} } } }, created_at: Math.floor(Date.now() / 1000) });
  const sig = createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
  const eventId = `evt_check_${stamp}`;
  const unsigned = await azure("/api/billing/webhook", { method: "POST", raw: body, headers: { "x-razorpay-event-id": eventId } });
  const badSig = await azure("/api/billing/webhook", { method: "POST", raw: body, headers: { "x-razorpay-signature": "b".repeat(64), "x-razorpay-event-id": eventId } });
  check("webhook unsigned / forged -> 400", unsigned.status === 400 && badSig.status === 400, `${unsigned.status},${badSig.status}`);
  const signed = await azure("/api/billing/webhook", { method: "POST", raw: body, headers: { "x-razorpay-signature": sig, "x-razorpay-event-id": eventId } });
  check("webhook signed with the production secret -> 200 (unknown subscription ignored)", signed.status === 200 && signed.json?.ignored === "unknown workspace", signed.status);
  const replay = await azure("/api/billing/webhook", { method: "POST", raw: body, headers: { "x-razorpay-signature": sig, "x-razorpay-event-id": eventId } });
  check("replayed webhook -> 200 duplicate", replay.status === 200 && replay.json?.duplicate === true);
} finally {
  const del = await owner.call(W, { method: "DELETE" });
  check("clean-up: workspace deleted", del.status === 204, del.status);
  if (subscriptionId) {
    const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
    const res = await fetch(`https://api.razorpay.com/v1/subscriptions/${subscriptionId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ cancel_at_cycle_end: 0 }),
    });
    check("clean-up: throwaway Razorpay subscription cancelled", res.ok, res.status);
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
