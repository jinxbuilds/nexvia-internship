// Production check of FS-04 background jobs: notifications, webhooks, SSRF guard, sprint reports.
//   node scripts/check-jobs-prod.mjs [origin]   (default https://nexvia-fs04-jinx.vercel.app)
// Registers throwaway @example.test users, works in a throwaway workspace and deletes it at the end.
// Prints statuses and counts only (no cookies, passwords or webhook secrets).
import { randomUUID } from "node:crypto";

const API = process.argv[2] ?? "https://nexvia-fs04-jinx.vercel.app";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client() {
  let cookie = "";
  return async (path, { method = "GET", body } = {}) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
}

const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function user(name) {
  const call = client();
  const email = `jobs-check.${name}.${stamp}@example.test`;
  const reg = await call("/api/auth/register", { method: "POST", body: { email, name: `Jobs ${name}`, password: randomUUID() } });
  if (reg.status !== 201) throw new Error(`register ${name}: ${reg.status}`);
  return { call, email, id: reg.json.id, name: `Jobs ${name}` };
}

/** Polls fn until it returns a truthy value or the timeout passes. */
async function waitFor(fn, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(2000);
  }
}

const owner = await user("owner");
const member = await user("member");
const outsider = await user("outsider");
const slug = `jobs-${stamp}`;
const W = `/api/w/${slug}`;

let ws;
try {
  ws = await owner.call("/api/workspaces", { method: "POST", body: { name: "Jobs check", slug } });
  check("owner creates throwaway workspace", ws.status === 201);
  const add = await owner.call(`${W}/members`, { method: "POST", body: { email: member.email, role: "MEMBER" } });
  check("owner adds member", add.status === 201, add.status);
  const outsiderWs = await outsider.call("/api/workspaces", { method: "POST", body: { name: "Jobs outsider", slug: `${slug}-x` } });

  const project = (await owner.call(`${W}/projects`, { method: "POST", body: { key: "JOB", name: "Jobs" } })).json;
  const wf = (await owner.call(`${W}/projects/${project.id}/workflow`)).json;
  const status = Object.fromEntries(wf.statuses.map((s) => [s.name, s.id]));

  // ---- Webhooks: create (secret once), SSRF refusals, ping, event delivery ----
  const hookUrl = "https://httpbin.org/post";
  const created = await owner.call(`${W}/webhooks`, {
    method: "POST",
    body: { url: hookUrl, events: ["issue.created", "sprint.completed"] },
  });
  const hook = created.json;
  check("webhook created, secret returned once", created.status === 201 && /^whsec_/.test(hook?.secret ?? ""));
  const listed = await owner.call(`${W}/webhooks`);
  check("secret never returned by GET", listed.status === 200 && !listed.text.includes(hook.secret));
  const memberHooks = await member.call(`${W}/webhooks`);
  check("MEMBER cannot manage webhooks", memberHooks.status === 403, memberHooks.status);

  for (const bad of ["https://169.254.169.254/latest", "https://10.0.0.1/", "https://168.63.129.16/", "https://[::1]/", "http://example.com/"]) {
    const r = await owner.call(`${W}/webhooks`, { method: "POST", body: { url: bad, events: ["issue.created"] } });
    check(`refuses ${bad}`, r.status === 400 && r.json?.error?.code === "UNSAFE_WEBHOOK_URL", `${r.status} ${r.json?.error?.code}`);
  }

  const ping = await owner.call(`${W}/webhooks/${hook.id}/test`, { method: "POST", body: {} });
  check("test ping queued", ping.status === 202, ping.status);
  const pinged = await waitFor(async () => {
    const d = (await owner.call(`${W}/webhooks/${hook.id}/deliveries`)).json?.data ?? [];
    return d.find((x) => x.eventType === "ping" && x.status !== "PENDING");
  });
  check("ping delivered to httpbin", pinged?.status === "SUCCEEDED" && pinged.responseStatus === 200,
    pinged ? `${pinged.status} ${pinged.responseStatus} ${pinged.durationMs} ms, attempts ${pinged.attempts}` : "timed out");

  // ---- Notifications: assignment ----
  const assigned = (await owner.call(`${W}/projects/${project.id}/issues`, {
    method: "POST",
    body: { title: "Assigned to member", assigneeId: member.id, storyPoints: 3 },
  })).json;
  const created1 = await waitFor(async () => {
    const d = (await owner.call(`${W}/webhooks/${hook.id}/deliveries`)).json?.data ?? [];
    return d.find((x) => x.eventType === "issue.created" && x.status !== "PENDING");
  });
  check("issue.created delivered", created1?.status === "SUCCEEDED" && created1.responseStatus === 200,
    created1 ? `${created1.status} ${created1.responseStatus}` : "timed out");

  const gotAssigned = await waitFor(async () => {
    const n = (await member.call(`${W}/notifications`)).json?.data ?? [];
    return n.find((x) => x.type === "ISSUE_ASSIGNED" && x.issueId === assigned.id);
  });
  check("member notified of assignment", !!gotAssigned);
  const ownerCount = (await owner.call(`${W}/notifications/unread-count`)).json?.count;
  check("actor is not notified", ownerCount === 0, ownerCount);

  // ---- Notifications: mention ----
  const comment = await owner.call(`${W}/issues/${assigned.id}/comments`, {
    method: "POST",
    body: { body: `@${member.email} can you take a look?` },
  });
  check("owner comments with a mention", comment.status === 201, comment.status);
  const mentioned = await waitFor(async () => {
    const n = (await member.call(`${W}/notifications`)).json?.data ?? [];
    return n.find((x) => x.type === "MENTIONED" && x.issueId === assigned.id);
  });
  check("member notified of mention", !!mentioned);
  const all = (await member.call(`${W}/notifications`)).json?.data ?? [];
  check("mention replaces the comment notification", !all.some((x) => x.type === "COMMENT_ADDED"));
  const unread = (await member.call(`${W}/notifications/unread-count`)).json?.count;
  check("member unread count", unread === 2, unread);

  const foreign = await outsider.call(`${W}/notifications`);
  check("non-member gets 404", foreign.status === 404, foreign.status);
  const markOther = await owner.call(`${W}/notifications/${gotAssigned.id}/read`, { method: "POST", body: {} });
  check("another member's notification is 404", markOther.status === 404, markOther.status);
  const markOne = await member.call(`${W}/notifications/${gotAssigned.id}/read`, { method: "POST", body: {} });
  check("mark one read", markOne.status === 200 && !!markOne.json?.readAt);
  await member.call(`${W}/notifications/read-all`, { method: "POST", body: {} });
  const after = (await member.call(`${W}/notifications/unread-count`)).json?.count;
  check("mark all read", after === 0, after);

  // ---- Sprint: committed 2 issues (3 + 5 pts), 1 added after start (2 pts), 1 completed ----
  const sprint = (await owner.call(`${W}/projects/${project.id}/sprints`, { method: "POST", body: { name: "Jobs sprint" } })).json;
  await owner.call(`${W}/issues/${assigned.id}/sprint`, { method: "POST", body: { sprintId: sprint.id } });
  const second = (await owner.call(`${W}/projects/${project.id}/issues`, {
    method: "POST",
    body: { title: "Committed, not done", storyPoints: 5, sprintId: sprint.id },
  })).json;
  const start = await owner.call(`${W}/sprints/${sprint.id}/start`, { method: "POST", body: {} });
  check("sprint started", start.status === 200, start.status);
  const added = (await owner.call(`${W}/projects/${project.id}/issues`, {
    method: "POST",
    body: { title: "Added after start", storyPoints: 2, sprintId: sprint.id },
  })).json;
  for (const to of ["In Progress", "Done"]) {
    await owner.call(`${W}/issues/${assigned.id}/move`, { method: "POST", body: { statusId: status[to] } });
  }
  for (const to of ["In Progress", "Done"]) {
    await owner.call(`${W}/issues/${added.id}/move`, { method: "POST", body: { statusId: status[to] } });
  }
  const started = await waitFor(async () => {
    const n = (await member.call(`${W}/notifications`)).json?.data ?? [];
    return n.find((x) => x.type === "SPRINT_STARTED");
  });
  check("assignee notified of sprint start", !!started);

  const complete = await owner.call(`${W}/sprints/${sprint.id}/complete`, { method: "POST", body: { moveOpenIssuesTo: null } });
  check("sprint completed", complete.status === 200, complete.status);

  const report = await waitFor(async () => {
    const r = await owner.call(`${W}/reports/sprints/${sprint.id}`);
    return r.status === 200 ? r.json : null;
  });
  check("sprint report built", !!report);
  if (report) {
    const fig = (k) => report[k];
    check("committed 8 pts / 2 issues", fig("committedPoints") === 8 && fig("committedIssues") === 2,
      `${fig("committedPoints")} / ${fig("committedIssues")}`);
    check("completed 5 pts / 2 issues", fig("completedPoints") === 5 && fig("completedIssues") === 2,
      `${fig("completedPoints")} / ${fig("completedIssues")}`);
    check("carried over 5 pts / 1 issue to backlog", fig("carriedOverPoints") === 5 && fig("carriedOverIssues") === 1 && fig("carriedOverTo") === null,
      `${fig("carriedOverPoints")} / ${fig("carriedOverIssues")}`);
    check("added after start 2 pts / 1 issue", fig("addedPoints") === 2 && fig("addedIssues") === 1,
      `${fig("addedPoints")} / ${fig("addedIssues")}`);
    check("issue list", report.issues?.length === 3 && report.issues.some((i) => i.id === second.id && i.outcome === "CARRIED_OVER"));
  }
  const csv = await member.call(`${W}/reports/sprints/${sprint.id}/csv`);
  check("CSV download (member)", csv.status === 200 && /text\/csv/.test(csv.headers.get("content-type") ?? "")
    && /attachment/.test(csv.headers.get("content-disposition") ?? "") && csv.text.includes("JOB-"),
    `${csv.status} ${csv.headers.get("content-type")}`);
  const outsiderReport = await outsider.call(`${W}/reports/sprints/${sprint.id}`);
  check("non-member cannot read the report", outsiderReport.status === 404, outsiderReport.status);

  const completedHook = await waitFor(async () => {
    const d = (await owner.call(`${W}/webhooks/${hook.id}/deliveries`)).json?.data ?? [];
    return d.find((x) => x.eventType === "sprint.completed" && x.status !== "PENDING");
  });
  check("sprint.completed delivered", completedHook?.status === "SUCCEEDED", completedHook?.status ?? "timed out");
  const notifyDone = await waitFor(async () => {
    const n = (await member.call(`${W}/notifications`)).json?.data ?? [];
    return n.find((x) => x.type === "SPRINT_COMPLETED");
  });
  check("assignee notified of sprint completion", !!notifyDone);
  const weekly = await owner.call(`${W}/reports/weekly`);
  check("weekly summaries endpoint", weekly.status === 200 && Array.isArray(weekly.json?.data), weekly.status);

  const audit = (await owner.call(`${W}/audit-log?limit=100`)).json?.data ?? [];
  check("webhook creation audited", audit.some((e) => e.action === "webhook.created"), audit.length);

  if (outsiderWs.status === 201) await outsider.call(`/api/w/${slug}-x`, { method: "DELETE" });
} finally {
  if (ws?.status === 201) {
    const del = await owner.call(W, { method: "DELETE" });
    check("throwaway workspace deleted", del.status === 204, del.status);
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
