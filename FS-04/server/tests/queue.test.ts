import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { reconcileOutbox } from "../src/queue/dispatch.js";
import { getQueue } from "../src/queue/queues.js";
import { registerSchedulers, SCHEDULES } from "../src/queue/workers.js";
import { createIssue, setupWorkspace } from "./helpers.js";
import { waitForQueuesIdle } from "./queue-helpers.js";

const HOUR_MS = 60 * 60 * 1000;

describe("transactional outbox", () => {
  it("records an event with the change and marks it dispatched after commit", async () => {
    const { owner, workspace, project } = await setupWorkspace();
    const issue = await createIssue(owner, workspace.slug, project.id, { title: "Outbox" });

    const events = await prisma.domainEvent.findMany({ where: { workspaceId: workspace.id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "issue.created", actorId: owner.id });
    expect(events[0]!.dispatchedAt).not.toBeNull();
    expect(events[0]!.payload).toMatchObject({ issue: { id: issue.id, key: issue.key, title: "Outbox" } });
  });

  it("writes no event when the transaction rolls back", async () => {
    const { owner, workspace, base } = await setupWorkspace();
    const res = await owner.agent
      .post(`${base}/projects/00000000-0000-7000-8000-000000000000/issues`)
      .send({ title: "Nope" });
    expect(res.status).toBe(404);
    expect(await prisma.domainEvent.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });

  it("reconcile dispatches events left undispatched, exactly once", async () => {
    const { owner, workspace, project } = await setupWorkspace();
    await createIssue(owner, workspace.slug, project.id);
    // Simulate a dispatch that never happened (Redis down when the request committed).
    await prisma.domainEvent.updateMany({
      where: { workspaceId: workspace.id },
      data: { dispatchedAt: null, createdAt: new Date(Date.now() - 60_000) },
    });

    expect(await reconcileOutbox()).toBe(1);
    expect(await reconcileOutbox()).toBe(0);
    const event = await prisma.domainEvent.findFirstOrThrow({ where: { workspaceId: workspace.id } });
    expect(event.dispatchedAt).not.toBeNull();
  });

  it("reconcile leaves very recent events to their normal dispatch", async () => {
    const { owner, workspace, project } = await setupWorkspace();
    await createIssue(owner, workspace.slug, project.id);
    await prisma.domainEvent.updateMany({ where: { workspaceId: workspace.id }, data: { dispatchedAt: null } });
    expect(await reconcileOutbox()).toBe(0);
  });
});

describe("hourly maintenance job", () => {
  it("sweeps stale uploads and reconciles the outbox through the worker", async () => {
    const { owner, workspace, project, base } = await setupWorkspace();
    const issue = await createIssue(owner, workspace.slug, project.id);
    const upload = await owner.agent
      .post(`${base}/issues/${issue.id}/attachments`)
      .send({ fileName: "stale.txt", contentType: "text/plain", sizeBytes: 3 });
    expect(upload.status).toBe(201);
    await prisma.attachment.update({
      where: { id: upload.body.attachment.id },
      data: { createdAt: new Date(Date.now() - 2 * HOUR_MS) },
    });
    await prisma.domainEvent.updateMany({
      where: { workspaceId: workspace.id },
      data: { dispatchedAt: null, createdAt: new Date(Date.now() - 60_000) },
    });

    const job = await getQueue("maintenance").add("hourly-maintenance", {});
    await waitForQueuesIdle();

    const done = await getQueue("maintenance").getJob(job.id!);
    expect(await done?.getState()).toBe("completed");
    expect(done?.returnvalue).toEqual({ staleUploads: 1, events: 1, deliveries: 0 });
    expect(await prisma.attachment.count({ where: { id: upload.body.attachment.id } })).toBe(0);
    expect(await prisma.domainEvent.count({ where: { workspaceId: workspace.id, dispatchedAt: null } })).toBe(0);
  });
});

describe("job schedulers", () => {
  it("registers each scheduler once, however many replicas start", async () => {
    await Promise.all([registerSchedulers(), registerSchedulers()]);
    try {
      for (const s of SCHEDULES) {
        const schedulers = await getQueue(s.queue).getJobSchedulers();
        expect(schedulers.filter((j) => j.key === s.id)).toHaveLength(1);
      }
    } finally {
      for (const s of SCHEDULES) await getQueue(s.queue).removeJobScheduler(s.id);
    }
  });

  it("never runs a scheduled job more often than hourly (Neon free compute)", () => {
    for (const s of SCHEDULES) {
      const [minute, hour] = s.pattern.split(" ");
      // A fixed minute means at most one run per hour.
      expect(minute, s.id).toMatch(/^\d+$/);
      expect(hour, s.id).toBeDefined();
    }
  });
});
