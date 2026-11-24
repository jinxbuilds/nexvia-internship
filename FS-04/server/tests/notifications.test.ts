import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { mentionedEmails } from "../src/modules/comments/mentions.js";
import { addMember, createIssue, createSprint, registerUser, setupWorkspace, type TestUser } from "./helpers.js";
import { waitForQueuesIdle } from "./queue-helpers.js";

type Notification = {
  id: string;
  type: string;
  issueId: string | null;
  sprintId: string | null;
  readAt: string | null;
  data: { actor?: { id: string; name: string }; issue?: { key: string; title: string }; excerpt?: string };
};

async function setup() {
  const ctx = await setupWorkspace("Notif", "NTF");
  const dana = await registerUser("Dana");
  const eli = await registerUser("Eli");
  await addMember(ctx.owner, ctx.workspace.slug, dana, "MEMBER");
  await addMember(ctx.owner, ctx.workspace.slug, eli, "MEMBER");
  return { ...ctx, dana, eli };
}

async function inbox(user: TestUser, base: string, query: Record<string, string> = {}) {
  await waitForQueuesIdle();
  const res = await user.agent.get(`${base}/notifications`).query(query);
  expect(res.status).toBe(200);
  return res.body.data as Notification[];
}

async function unread(user: TestUser, base: string) {
  const res = await user.agent.get(`${base}/notifications/unread-count`);
  expect(res.status).toBe(200);
  return res.body.count as number;
}

describe("notifications per event", () => {
  it("notifies a member assigned at creation and on reassignment, never the actor", async () => {
    const { owner, dana, eli, workspace, project, base } = await setup();
    const issue = await createIssue(owner, workspace.slug, project.id, { title: "Fix login", assigneeId: dana.id });

    const forDana = await inbox(dana, base);
    expect(forDana).toHaveLength(1);
    expect(forDana[0]).toMatchObject({
      type: "ISSUE_ASSIGNED",
      issueId: issue.id,
      readAt: null,
      data: { actor: { id: owner.id }, issue: { key: issue.key, title: "Fix login" } },
    });

    // Reassigning to Eli notifies Eli; editing another field does not notify again.
    await owner.agent.patch(`${base}/issues/${issue.id}`).send({ assigneeId: eli.id }).expect(200);
    await owner.agent.patch(`${base}/issues/${issue.id}`).send({ title: "Fix login flow" }).expect(200);
    expect((await inbox(eli, base)).map((n) => n.type)).toEqual(["ISSUE_ASSIGNED"]);
    expect(await inbox(dana, base)).toHaveLength(1);

    // Assigning yourself is not news to you.
    await dana.agent.patch(`${base}/issues/${issue.id}`).send({ assigneeId: dana.id }).expect(200);
    expect(await inbox(dana, base)).toHaveLength(1);
    expect(await inbox(owner, base)).toHaveLength(0);
  });

  it("notifies the reporter and assignee of a comment, but not its author", async () => {
    const { owner, dana, eli, workspace, project, base } = await setup();
    const issue = await createIssue(owner, workspace.slug, project.id, { assigneeId: dana.id });
    await waitForQueuesIdle();
    await prisma.notification.deleteMany({});

    await eli.agent.post(`${base}/issues/${issue.id}/comments`).send({ body: "Looks good to me" }).expect(201);
    const forOwner = await inbox(owner, base);
    const forDana = await inbox(dana, base);
    expect(forOwner.map((n) => n.type)).toEqual(["COMMENT_ADDED"]);
    expect(forDana.map((n) => n.type)).toEqual(["COMMENT_ADDED"]);
    expect(forOwner[0]!.data).toMatchObject({ actor: { id: eli.id }, excerpt: "Looks good to me" });
    expect(await inbox(eli, base)).toHaveLength(0);

    // The assignee commenting notifies only the reporter.
    await dana.agent.post(`${base}/issues/${issue.id}/comments`).send({ body: "On it" }).expect(201);
    expect(await inbox(owner, base)).toHaveLength(2);
    expect(await inbox(dana, base)).toHaveLength(1);
  });

  it("notifies @mentioned members once, as a mention rather than a comment", async () => {
    const { owner, dana, eli, workspace, project, base } = await setup();
    const outsider = await registerUser("Outsider");
    const issue = await createIssue(owner, workspace.slug, project.id, { assigneeId: dana.id });
    await waitForQueuesIdle();
    await prisma.notification.deleteMany({});

    const body = `@${dana.email.toUpperCase()} and @${eli.email}, please check. Not @${outsider.email}.`;
    await owner.agent.post(`${base}/issues/${issue.id}/comments`).send({ body }).expect(201);

    expect((await inbox(dana, base)).map((n) => n.type)).toEqual(["MENTIONED"]);
    expect((await inbox(eli, base)).map((n) => n.type)).toEqual(["MENTIONED"]);
    expect(await prisma.notification.count({ where: { userId: outsider.id } })).toBe(0);
    expect(await inbox(owner, base)).toHaveLength(0);
  });

  it("notifies the sprint's assignees when it starts and completes", async () => {
    const { owner, dana, eli, workspace, project, base } = await setup();
    const sprint = await createSprint(owner, workspace.slug, project.id);
    await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id, assigneeId: dana.id });
    await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id, assigneeId: dana.id });
    await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id });
    await waitForQueuesIdle();
    await prisma.notification.deleteMany({});

    await owner.agent.post(`${base}/sprints/${sprint.id}/start`).send({}).expect(200);
    // Dana's open issues leave the sprint on completion, but she is still notified.
    await owner.agent.post(`${base}/sprints/${sprint.id}/complete`).send({}).expect(200);

    const types = (await inbox(dana, base)).map((n) => n.type).sort();
    expect(types).toEqual(["SPRINT_COMPLETED", "SPRINT_STARTED"]);
    expect((await inbox(dana, base))[0]).toMatchObject({ sprintId: sprint.id });
    expect(await inbox(eli, base)).toHaveLength(0);
    expect(await inbox(owner, base)).toHaveLength(0);
  });

  it("creates nothing twice when a notification job runs again", async () => {
    const { owner, dana, workspace, project, base } = await setup();
    await createIssue(owner, workspace.slug, project.id, { assigneeId: dana.id });
    await waitForQueuesIdle();
    const { processNotifications } = await import("../src/queue/processors/notifications.js");
    const event = await prisma.domainEvent.findFirstOrThrow({ where: { workspaceId: workspace.id, type: "issue.assigned" } });
    const again = await processNotifications({ data: { eventId: event.id } } as never);
    expect(again).toEqual({ created: 0 });
    expect(await inbox(dana, base)).toHaveLength(1);
  });
});

describe("reading notifications", () => {
  it("counts unread, marks one and all as read, and pages newest first", async () => {
    const { owner, dana, workspace, project, base } = await setup();
    for (let i = 0; i < 3; i++) await createIssue(owner, workspace.slug, project.id, { assigneeId: dana.id });
    await waitForQueuesIdle();
    expect(await unread(dana, base)).toBe(3);

    const page1 = await dana.agent.get(`${base}/notifications`).query({ limit: 2 });
    expect(page1.body.data).toHaveLength(2);
    const page2 = await dana.agent.get(`${base}/notifications`).query({ limit: 2, cursor: page1.body.nextCursor });
    expect(page2.body.data).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();

    const first = page1.body.data[0] as Notification;
    const read = await dana.agent.post(`${base}/notifications/${first.id}/read`).send({});
    expect(read.status).toBe(200);
    expect(read.body.readAt).not.toBeNull();
    expect(await unread(dana, base)).toBe(2);
    expect(await inbox(dana, base, { unread: "true" })).toHaveLength(2);

    const all = await dana.agent.post(`${base}/notifications/read-all`).send({});
    expect(all.body).toEqual({ updated: 2 });
    expect(await unread(dana, base)).toBe(0);
  });

  it("never shows or changes another member's notifications", async () => {
    const { owner, dana, eli, workspace, project, base } = await setup();
    await createIssue(owner, workspace.slug, project.id, { assigneeId: dana.id });
    const [mine] = await inbox(dana, base);

    expect(await inbox(eli, base)).toHaveLength(0);
    expect((await eli.agent.post(`${base}/notifications/${mine!.id}/read`).send({})).status).toBe(404);
    await eli.agent.post(`${base}/notifications/read-all`).send({}).expect(200);
    expect(await unread(dana, base)).toBe(1);
  });

  it("keeps notifications inside their workspace", async () => {
    const a = await setup();
    const other = await setupWorkspace("Other", "OTH");
    await addMember(other.owner, other.workspace.slug, a.dana, "MEMBER");
    await createIssue(other.owner, other.workspace.slug, other.project.id, { assigneeId: a.dana.id });
    await createIssue(a.owner, a.workspace.slug, a.project.id, { assigneeId: a.dana.id });

    const inA = await inbox(a.dana, a.base);
    const inOther = await inbox(a.dana, other.base);
    expect(inA).toHaveLength(1);
    expect(inOther).toHaveLength(1);
    expect(inA[0]!.id).not.toBe(inOther[0]!.id);
    expect((await a.dana.agent.post(`${a.base}/notifications/${inOther[0]!.id}/read`).send({})).status).toBe(404);
  });

  it("removes a member's notifications when they leave the workspace", async () => {
    const { owner, dana, workspace, project, base } = await setup();
    await createIssue(owner, workspace.slug, project.id, { assigneeId: dana.id });
    await waitForQueuesIdle();
    await owner.agent.patch(`${base}/issues/${(await prisma.issue.findFirstOrThrow()).id}`).send({ assigneeId: null });
    await owner.agent.delete(`${base}/members/${dana.id}`).expect(204);
    expect(await prisma.notification.count({ where: { userId: dana.id } })).toBe(0);
  });
});

describe("mention parsing", () => {
  it("finds @email mentions and ignores plain addresses", () => {
    expect(mentionedEmails("cc @Dana@Example.com, @eli@x.io. and bob@example.com")).toEqual([
      "dana@example.com",
      "eli@x.io",
    ]);
    expect(mentionedEmails("no mentions here")).toEqual([]);
  });
});
