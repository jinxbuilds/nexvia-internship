import { createHmac, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { AUTO_DISABLE_AFTER, MAX_ATTEMPTS } from "../src/queue/processors/webhooks.js";
import { addMember, createIssue, registerUser, setupWorkspace, type TestUser } from "./helpers.js";
import { waitForQueuesIdle } from "./queue-helpers.js";

interface Received {
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  at: number;
}

type Reply = { status: number; headers?: Record<string, string> };

const servers: http.Server[] = [];

/** A local webhook receiver; `reply` decides the response to the n-th request (0-based). */
async function startReceiver(reply: (n: number) => Reply = () => ({ status: 200 })) {
  const received: Received[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      const n = received.length;
      received.push({ path: req.url ?? "", headers: req.headers, body, at: performance.now() });
      const r = reply(n);
      res.writeHead(r.status, r.headers).end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return { received, url: `http://127.0.0.1:${port}/hook` };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => {
        s.closeAllConnections();
        s.close(resolve);
      })));
});

async function createWebhook(user: TestUser, base: string, url: string, events: string[] = ["issue.created"]) {
  const res = await user.agent.post(`${base}/webhooks`).send({ url, events });
  expect(res.status).toBe(201);
  return res.body as { id: string; secret: string; url: string; events: string[] };
}

async function deliveriesOf(user: TestUser, base: string, webhookId: string) {
  await waitForQueuesIdle();
  const res = await user.agent.get(`${base}/webhooks/${webhookId}/deliveries`);
  expect(res.status).toBe(200);
  return res.body.data as {
    id: string;
    eventType: string;
    status: string;
    attempts: number;
    responseStatus: number | null;
    durationMs: number | null;
    error: string | null;
  }[];
}

/** What a receiver does: recompute the HMAC over `${X-Timestamp}.${raw body}` and compare. */
function verifySignature(secret: string, r: Received) {
  const timestamp = String(r.headers["x-timestamp"]);
  const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${r.body}`).digest("hex")}`;
  const given = String(r.headers["x-signature"]);
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

describe("managing webhooks", () => {
  it("shows the secret once, stores it encrypted and never returns it again", async () => {
    const { owner, workspace, base } = await setupWorkspace();
    const hook = await createWebhook(owner, base, "http://127.0.0.1:9/hook");
    expect(hook.secret).toMatch(/^whsec_[\w-]{32}$/);

    const list = await owner.agent.get(`${base}/webhooks`).expect(200);
    expect(list.body.events).toContain("sprint.completed");
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).not.toHaveProperty("secret");
    expect(list.body.data[0]).not.toHaveProperty("secretCiphertext");

    const row = await prisma.webhook.findUniqueOrThrow({ where: { id: hook.id } });
    expect(row.secretCiphertext).not.toContain(hook.secret);
    const audit = await prisma.auditLog.findMany({ where: { workspaceId: workspace.id, entityType: "webhook" } });
    expect(audit.map((a) => a.action)).toEqual(["webhook.created"]);
    expect(JSON.stringify(audit)).not.toContain("whsec_");
  });

  it("lets only owners and admins manage webhooks", async () => {
    const { owner, workspace, base } = await setupWorkspace();
    const admin = await registerUser("Admin");
    const member = await registerUser("Member");
    const viewer = await registerUser("Viewer");
    await addMember(owner, workspace.slug, admin, "ADMIN");
    await addMember(owner, workspace.slug, member, "MEMBER");
    await addMember(owner, workspace.slug, viewer, "VIEWER");

    const hook = await createWebhook(admin, base, "http://127.0.0.1:9/hook");
    for (const user of [member, viewer]) {
      expect((await user.agent.get(`${base}/webhooks`)).status).toBe(403);
      expect((await user.agent.post(`${base}/webhooks`).send({ url: "http://127.0.0.1:9/", events: ["issue.created"] })).status).toBe(403);
      expect((await user.agent.get(`${base}/webhooks/${hook.id}/deliveries`)).status).toBe(403);
    }
  });

  it("refuses URLs that point at private, metadata or Azure platform addresses", async () => {
    const { owner, base } = await setupWorkspace();
    const unsafe = [
      "https://10.0.0.1/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://168.63.129.16/",
      "https://192.168.1.10/",
      "https://[fd00::1]/",
      "http://[::ffff:10.0.0.1]/",
      "https://user:secret@example.com/",
      "ftp://example.com/",
    ];
    for (const url of unsafe) {
      const res = await owner.agent.post(`${base}/webhooks`).send({ url, events: ["issue.created"] });
      expect({ url, status: res.status, code: res.body.error?.code }).toEqual({ url, status: 400, code: "UNSAFE_WEBHOOK_URL" });
    }
    const hook = await createWebhook(owner, base, "http://127.0.0.1:9/hook");
    const patch = await owner.agent.patch(`${base}/webhooks/${hook.id}`).send({ url: "https://168.63.129.16/" });
    expect(patch.status).toBe(400);
    expect(await prisma.webhook.count()).toBe(1);
  });
});

describe("delivering webhooks", () => {
  it("POSTs a signed JSON payload the receiver can verify", async () => {
    const { owner, workspace, project, base } = await setupWorkspace();
    const receiver = await startReceiver();
    const hook = await createWebhook(owner, base, receiver.url);

    const issue = await createIssue(owner, workspace.slug, project.id, { title: "Signed" });
    const [delivery] = await deliveriesOf(owner, base, hook.id);

    expect(receiver.received).toHaveLength(1);
    const r = receiver.received[0]!;
    expect(r.headers["content-type"]).toBe("application/json");
    expect(r.headers["x-webhook-event"]).toBe("issue.created");
    expect(r.headers["x-webhook-delivery"]).toBe(delivery!.id);
    expect(Math.abs(Number(r.headers["x-timestamp"]) - Date.now() / 1000)).toBeLessThan(60);
    expect(verifySignature(hook.secret, r)).toBe(true);
    expect(verifySignature("whsec_wrong", r)).toBe(false);

    const body = JSON.parse(r.body);
    expect(body).toMatchObject({
      type: "issue.created",
      workspace: { id: workspace.id, slug: workspace.slug },
      data: { issue: { id: issue.id, key: issue.key, title: "Signed" } },
    });
    expect(delivery).toMatchObject({ eventType: "issue.created", status: "SUCCEEDED", attempts: 1, responseStatus: 200, error: null });
    expect(delivery!.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("sends only the events an endpoint subscribed to", async () => {
    const { owner, workspace, project, base } = await setupWorkspace();
    const receiver = await startReceiver();
    const hook = await createWebhook(owner, base, receiver.url, ["issue.moved"]);

    const issue = await createIssue(owner, workspace.slug, project.id);
    await owner.agent.patch(`${base}/issues/${issue.id}`).send({ title: "Renamed" }).expect(200);
    expect(await deliveriesOf(owner, base, hook.id)).toHaveLength(0);

    await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.inProgress }).expect(200);
    const deliveries = await deliveriesOf(owner, base, hook.id);
    expect(deliveries.map((d) => d.eventType)).toEqual(["issue.moved"]);
    expect(JSON.parse(receiver.received[0]!.body).data).toMatchObject({ from: { name: "To Do" }, to: { name: "In Progress" } });
  });

  it("retries a failing endpoint 5 times with growing delays, then records the failure", async () => {
    const { owner, workspace, project, base } = await setupWorkspace();
    const receiver = await startReceiver(() => ({ status: 500 }));
    const hook = await createWebhook(owner, base, receiver.url);

    await createIssue(owner, workspace.slug, project.id);
    const [delivery] = await deliveriesOf(owner, base, hook.id);

    expect(receiver.received).toHaveLength(MAX_ATTEMPTS);
    expect(delivery).toMatchObject({ status: "FAILED", attempts: MAX_ATTEMPTS, responseStatus: 500, error: "HTTP 500" });
    // Exponential backoff from WEBHOOK_BACKOFF_MS (20 ms in tests): 20, 40, 80, 160 ms at least.
    const gaps = receiver.received.slice(1).map((r, i) => r.at - receiver.received[i]!.at);
    gaps.forEach((gap, i) => expect(gap).toBeGreaterThanOrEqual(20 * 2 ** i - 5));
    // The same body is sent every time; each attempt is signed afresh.
    expect(new Set(receiver.received.map((r) => r.body)).size).toBe(1);
    expect(receiver.received.every((r) => verifySignature(hook.secret, r))).toBe(true);
    expect((await prisma.webhook.findUniqueOrThrow({ where: { id: hook.id } })).consecutiveFailures).toBe(1);
  });

  it("succeeds on a later attempt when the endpoint recovers", async () => {
    const { owner, workspace, project, base } = await setupWorkspace();
    const receiver = await startReceiver((n) => ({ status: n < 2 ? 503 : 204 }));
    const hook = await createWebhook(owner, base, receiver.url);
    await createIssue(owner, workspace.slug, project.id);
    const [delivery] = await deliveriesOf(owner, base, hook.id);
    expect(delivery).toMatchObject({ status: "SUCCEEDED", attempts: 3, responseStatus: 204, error: null });
  });

  it("does not follow redirects", async () => {
    const { owner, base } = await setupWorkspace();
    const receiver = await startReceiver(() => ({ status: 302, headers: { Location: "/landing" } }));
    const hook = await createWebhook(owner, base, receiver.url);
    await owner.agent.post(`${base}/webhooks/${hook.id}/test`).send({}).expect(202);
    const [delivery] = await deliveriesOf(owner, base, hook.id);
    expect(delivery).toMatchObject({ status: "FAILED", responseStatus: 302, error: "Redirect (HTTP 302) not followed" });
    expect(receiver.received.every((r) => r.path === "/hook")).toBe(true);
  });

  it("checks the address again at delivery time and does not retry an unsafe one", async () => {
    const { owner, base } = await setupWorkspace();
    const hook = await createWebhook(owner, base, "http://127.0.0.1:9/hook");
    // As if DNS for the saved host now pointed at a private address.
    await prisma.webhook.update({ where: { id: hook.id }, data: { url: "http://10.0.0.5/hook" } });
    await owner.agent.post(`${base}/webhooks/${hook.id}/test`).send({}).expect(202);
    const [delivery] = await deliveriesOf(owner, base, hook.id);
    expect(delivery).toMatchObject({ status: "FAILED", attempts: 1, responseStatus: null });
    expect(delivery!.error).toContain("non-public address (10.0.0.5)");
  });

  it("sends a test ping on request", async () => {
    const { owner, workspace, base } = await setupWorkspace();
    const receiver = await startReceiver();
    const hook = await createWebhook(owner, base, receiver.url);
    const ping = await owner.agent.post(`${base}/webhooks/${hook.id}/test`).send({});
    expect(ping.status).toBe(202);
    expect(ping.body).toMatchObject({ eventType: "ping", status: "PENDING" });

    const [delivery] = await deliveriesOf(owner, base, hook.id);
    expect(delivery).toMatchObject({ id: ping.body.id, status: "SUCCEEDED", responseStatus: 200 });
    const body = JSON.parse(receiver.received[0]!.body);
    expect(body).toMatchObject({ type: "ping", workspace: { slug: workspace.slug }, data: { webhook: { id: hook.id } } });
    expect(verifySignature(hook.secret, receiver.received[0]!)).toBe(true);
  });

  it("signs with the new secret after rotation", async () => {
    const { owner, base } = await setupWorkspace();
    const receiver = await startReceiver();
    const hook = await createWebhook(owner, base, receiver.url);
    const rotated = await owner.agent.post(`${base}/webhooks/${hook.id}/rotate-secret`).send({});
    expect(rotated.status).toBe(200);
    expect(rotated.body.secret).not.toBe(hook.secret);

    await owner.agent.post(`${base}/webhooks/${hook.id}/test`).send({}).expect(202);
    await waitForQueuesIdle();
    expect(verifySignature(rotated.body.secret, receiver.received[0]!)).toBe(true);
    expect(verifySignature(hook.secret, receiver.received[0]!)).toBe(false);
  });
});

describe("auto-disable", () => {
  it(`disables an endpoint after ${AUTO_DISABLE_AFTER} failed deliveries in a row and stops sending to it`, async () => {
    const { owner, workspace, project, base } = await setupWorkspace();
    const receiver = await startReceiver(() => ({ status: 500 }));
    const hook = await createWebhook(owner, base, receiver.url);
    await prisma.webhook.update({ where: { id: hook.id }, data: { consecutiveFailures: AUTO_DISABLE_AFTER - 1 } });

    await owner.agent.post(`${base}/webhooks/${hook.id}/test`).send({}).expect(202);
    await waitForQueuesIdle();
    const disabled = (await owner.agent.get(`${base}/webhooks`)).body.data[0];
    expect(disabled).toMatchObject({ enabled: false, consecutiveFailures: AUTO_DISABLE_AFTER });
    expect(disabled.disabledReason).toMatch(/Disabled automatically/);

    // Events are no longer delivered to it.
    const before = receiver.received.length;
    await createIssue(owner, workspace.slug, project.id);
    await waitForQueuesIdle();
    expect(receiver.received.length).toBe(before);
    expect(await prisma.webhookDelivery.count({ where: { webhookId: hook.id, eventType: "issue.created" } })).toBe(0);

    // Re-enabling clears the failure count.
    const enabled = await owner.agent.patch(`${base}/webhooks/${hook.id}`).send({ enabled: true });
    expect(enabled.body).toMatchObject({ enabled: true, consecutiveFailures: 0, disabledReason: null });
  });

  it("resets the failure count after a successful delivery", async () => {
    const { owner, base } = await setupWorkspace();
    const receiver = await startReceiver();
    const hook = await createWebhook(owner, base, receiver.url);
    await prisma.webhook.update({ where: { id: hook.id }, data: { consecutiveFailures: 3 } });
    await owner.agent.post(`${base}/webhooks/${hook.id}/test`).send({}).expect(202);
    await waitForQueuesIdle();
    expect((await prisma.webhook.findUniqueOrThrow({ where: { id: hook.id } })).consecutiveFailures).toBe(0);
  });
});
