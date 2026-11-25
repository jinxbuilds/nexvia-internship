/**
 * Cross-tenant isolation suite.
 *
 * Two workspaces (A and B) are populated through the API. Alice owns A only;
 * Bob owns B. Every workspace route is then called by Alice:
 *   1. with B's slug              -> 404 (not a member)
 *   2. with A's slug and B's ids  -> 404 (ids do not exist inside A)
 *   3. with B's ids inside bodies -> 404
 * and B's data must be byte-for-byte unchanged afterwards. A guard test fails if
 * a route is added to the app without being listed here.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { WORKSPACE_ROUTES } from "../src/app.js";
import { Prisma } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { TenantScopeError, tenantClient } from "../src/lib/tenant-prisma.js";
import {
  addMember,
  createIssue,
  createProject,
  createSprint,
  createWorkspace,
  registerUser,
  type TestUser,
  uploadAttachment,
} from "./helpers.js";
import { waitForQueuesIdle } from "./queue-helpers.js";

type Fixture = Awaited<ReturnType<typeof buildTenant>>;

async function buildTenant(name: string, key: string, owner: TestUser, member: TestUser) {
  const workspace = await createWorkspace(owner, name);
  await addMember(owner, workspace.slug, member, "MEMBER");
  const project = await createProject(owner, workspace.slug, key);
  const sprint = await createSprint(owner, workspace.slug, project.id, `${name} sprint`);
  const nextSprint = await createSprint(owner, workspace.slug, project.id, `${name} next sprint`);
  const issue = await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id, assigneeId: member.id });
  const other = await createIssue(owner, workspace.slug, project.id);
  const comment = await owner.agent
    .post(`/api/w/${workspace.slug}/issues/${issue.id}/comments`)
    .send({ body: `${name} comment` });
  expect(comment.status).toBe(201);
  const attachment = await uploadAttachment(owner, workspace.slug, issue.id, { fileName: `${name}.txt` });
  // A finished sprint, so the report routes have a real report to (not) reach.
  const doneSprint = await createSprint(owner, workspace.slug, project.id, `${name} done sprint`);
  await owner.agent.post(`/api/w/${workspace.slug}/sprints/${doneSprint.id}/start`).send({}).expect(200);
  await owner.agent.post(`/api/w/${workspace.slug}/sprints/${doneSprint.id}/complete`).send({}).expect(200);
  // The member was assigned the issue; that notification is theirs.
  await waitForQueuesIdle();
  await prisma.sprintReport.findFirstOrThrow({ where: { sprintId: doneSprint.id } });
  const notification = await prisma.notification.findFirstOrThrow({
    where: { workspaceId: workspace.id, userId: member.id },
  });
  // Created last and subscribed to issue.created only, so nothing below delivers to it.
  const webhook = await owner.agent
    .post(`/api/w/${workspace.slug}/webhooks`)
    .send({ url: "http://127.0.0.1:9/hook", events: ["issue.created"] });
  expect(webhook.status).toBe(201);
  return {
    owner,
    member,
    workspace,
    project,
    sprint,
    nextSprint,
    issue,
    other,
    ids: {
      projectId: project.id,
      boardId: project.boardId,
      issueId: issue.id,
      // Completed sprint: sprint routes 404 on it from another tenant just the same.
      sprintId: doneSprint.id,
      userId: member.id,
      statusId: project.inReview,
      commentId: comment.body.id,
      attachmentId: attachment.id,
      notificationId: notification.id,
      webhookId: webhook.body.id,
    } as Record<string, string>,
  };
}

/** Every row that belongs to a workspace, serialised for before/after comparison. */
async function snapshot(workspaceId: string) {
  const where = { workspaceId };
  const orderBy = { id: "asc" } as const;
  const data = {
    workspace: await prisma.workspace.findUnique({ where: { id: workspaceId } }),
    memberships: await prisma.membership.findMany({ where, orderBy }),
    projects: await prisma.project.findMany({ where, orderBy }),
    workflows: await prisma.workflow.findMany({ where, orderBy }),
    statuses: await prisma.workflowStatus.findMany({ where, orderBy }),
    transitions: await prisma.workflowTransition.findMany({ where, orderBy }),
    boards: await prisma.board.findMany({ where, orderBy }),
    sprints: await prisma.sprint.findMany({ where, orderBy }),
    issues: await prisma.issue.findMany({ where, orderBy }),
    comments: await prisma.comment.findMany({ where, orderBy }),
    attachments: await prisma.attachment.findMany({ where, orderBy }),
    auditLogs: await prisma.auditLog.findMany({ where, orderBy }),
    domainEvents: await prisma.domainEvent.findMany({ where, orderBy }),
    notifications: await prisma.notification.findMany({ where, orderBy }),
    webhooks: await prisma.webhook.findMany({ where, orderBy }),
    webhookDeliveries: await prisma.webhookDelivery.findMany({ where, orderBy }),
    sprintReports: await prisma.sprintReport.findMany({ where, orderBy }),
    weeklySummaries: await prisma.workspaceSummary.findMany({ where, orderBy }),
    subscriptions: await prisma.subscription.findMany({ where, orderBy }),
  };
  return JSON.stringify(data);
}

const routeKey = (r: { method: string; path: string }) => `${r.method.toUpperCase()} ${r.path}`;

/** A valid body for every write route, so that a 404 can only come from tenant scoping. */
function validBody(key: string, a: Fixture): object | undefined {
  const bodies: Record<string, object> = {
    "PATCH /": { name: "Renamed" },
    "POST /members": { email: "someone@example.test", role: "MEMBER" },
    "PATCH /members/:userId": { role: "VIEWER" },
    "POST /projects": { key: "HACK", name: "Hack" },
    "PATCH /projects/:projectId": { name: "Hacked" },
    "POST /projects/:projectId/workflow/statuses": { name: "Hacked", category: "TODO" },
    "POST /projects/:projectId/workflow/statuses/reorder": {
      statusIds: [a.project.done, a.project.inReview, a.project.inProgress, a.project.todo],
    },
    "PATCH /projects/:projectId/workflow/transitions": {
      transitions: [{ fromStatusId: a.project.todo, toStatusId: a.project.done }],
    },
    "PATCH /workflow-statuses/:statusId": { name: "Hacked" },
    "POST /projects/:projectId/boards": { name: "Hacked board" },
    "PATCH /boards/:boardId": { name: "Hacked board" },
    "POST /projects/:projectId/issues": { title: "Hacked issue" },
    "PATCH /issues/:issueId": { title: "Hacked" },
    "POST /issues/:issueId/move": { statusId: a.project.inProgress },
    "POST /issues/:issueId/sprint": { sprintId: null },
    "POST /issues/:issueId/comments": { body: "Hacked comment" },
    "PATCH /comments/:commentId": { body: "Hacked" },
    "POST /issues/:issueId/attachments": { fileName: "hack.txt", contentType: "text/plain", sizeBytes: 4 },
    "POST /attachments/:attachmentId/confirm": {},
    "POST /projects/:projectId/sprints": { name: "Hacked sprint" },
    "PATCH /sprints/:sprintId": { name: "Hacked sprint" },
    "POST /sprints/:sprintId/start": {},
    "POST /sprints/:sprintId/complete": {},
    "POST /notifications/read-all": {},
    "POST /notifications/:notificationId/read": {},
    "POST /webhooks": { url: "http://127.0.0.1:9/hook", events: ["issue.created"] },
    "PATCH /webhooks/:webhookId": { events: ["issue.updated"] },
    "POST /webhooks/:webhookId/rotate-secret": {},
    "POST /webhooks/:webhookId/test": {},
    "POST /billing/checkout": {},
    "POST /billing/checkout/confirm": { paymentId: "pay_Test", subscriptionId: "sub_Test", signature: "0".repeat(64) },
    "POST /billing/cancel": {},
    "POST /billing/portal": {},
  };
  return bodies[key];
}

function fillPath(path: string, ids: Record<string, string>) {
  return path.replace(/:(\w+)/g, (_, name: string) => {
    const id = ids[name];
    if (!id) throw new Error(`No fixture id for :${name} in ${path}`);
    return id;
  });
}

function send(user: TestUser, method: string, url: string, body?: object) {
  const req = user.agent[method as "get" | "post" | "put" | "patch" | "delete"](url);
  return body === undefined ? req : req.send(body);
}

describe("cross-tenant isolation", () => {
  let a: Fixture;
  let b: Fixture;

  beforeEach(async () => {
    const alice = await registerUser("Alice");
    const bob = await registerUser("Bob");
    const aliceDev = await registerUser("AliceDev");
    const bobDev = await registerUser("BobDev");
    a = await buildTenant("Alpha", "ALP", alice, aliceDev);
    b = await buildTenant("Beta", "BET", bob, bobDev);
  });

  it("covers every workspace route (guard)", () => {
    const keys = WORKSPACE_ROUTES.map(routeKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const route of WORKSPACE_ROUTES) {
      if (route.method === "post" || route.method === "patch") {
        expect(validBody(routeKey(route), a), `missing body for ${routeKey(route)}`).toBeDefined();
      }
      for (const [, name] of route.path.matchAll(/:(\w+)/g)) {
        expect(a.ids[name!], `missing fixture id for :${name} (${routeKey(route)})`).toBeDefined();
      }
    }
    // Adding a route must be a conscious change to this suite.
    expect(keys.sort()).toEqual(
      [
        "GET /",
        "PATCH /",
        "DELETE /",
        "GET /members",
        "POST /members",
        "PATCH /members/:userId",
        "DELETE /members/:userId",
        "GET /projects",
        "POST /projects",
        "GET /projects/:projectId",
        "PATCH /projects/:projectId",
        "DELETE /projects/:projectId",
        "GET /projects/:projectId/workflow",
        "POST /projects/:projectId/workflow/statuses",
        "POST /projects/:projectId/workflow/statuses/reorder",
        "PATCH /projects/:projectId/workflow/transitions",
        "PATCH /workflow-statuses/:statusId",
        "DELETE /workflow-statuses/:statusId",
        "GET /projects/:projectId/boards",
        "POST /projects/:projectId/boards",
        "GET /boards/:boardId",
        "PATCH /boards/:boardId",
        "DELETE /boards/:boardId",
        "GET /projects/:projectId/issues",
        "POST /projects/:projectId/issues",
        "GET /issues/:issueId",
        "PATCH /issues/:issueId",
        "DELETE /issues/:issueId",
        "POST /issues/:issueId/move",
        "POST /issues/:issueId/sprint",
        "GET /issues/:issueId/comments",
        "POST /issues/:issueId/comments",
        "PATCH /comments/:commentId",
        "DELETE /comments/:commentId",
        "GET /issues/:issueId/attachments",
        "POST /issues/:issueId/attachments",
        "POST /attachments/:attachmentId/confirm",
        "PUT /attachments/:attachmentId/content",
        "GET /attachments/:attachmentId/content",
        "GET /attachments/:attachmentId/download",
        "DELETE /attachments/:attachmentId",
        "GET /projects/:projectId/sprints",
        "POST /projects/:projectId/sprints",
        "GET /sprints/:sprintId",
        "PATCH /sprints/:sprintId",
        "DELETE /sprints/:sprintId",
        "POST /sprints/:sprintId/start",
        "POST /sprints/:sprintId/complete",
        "GET /audit-log",
        "GET /notifications",
        "GET /notifications/unread-count",
        "POST /notifications/read-all",
        "POST /notifications/:notificationId/read",
        "GET /webhooks",
        "POST /webhooks",
        "PATCH /webhooks/:webhookId",
        "DELETE /webhooks/:webhookId",
        "POST /webhooks/:webhookId/rotate-secret",
        "POST /webhooks/:webhookId/test",
        "GET /webhooks/:webhookId/deliveries",
        "GET /reports/sprints",
        "GET /reports/sprints/:sprintId",
        "GET /reports/sprints/:sprintId/csv",
        "GET /reports/weekly",
        "GET /billing",
        "POST /billing/checkout",
        "POST /billing/checkout/confirm",
        "POST /billing/cancel",
        "POST /billing/portal",
      ].sort(),
    );
  });

  it("returns 404 for every route when using another workspace's slug", async () => {
    const before = await snapshot(b.workspace.id);
    for (const route of WORKSPACE_ROUTES) {
      const url = `/api/w/${b.workspace.slug}${fillPath(route.path, b.ids)}`;
      const res = await send(a.owner, route.method, url, validBody(routeKey(route), a));
      expect({ route: routeKey(route), status: res.status }).toEqual({ route: routeKey(route), status: 404 });
    }
    expect(await snapshot(b.workspace.id)).toBe(before);
  });

  it("returns 404 for every route given another workspace's ids under your own slug", async () => {
    const beforeB = await snapshot(b.workspace.id);
    const routesWithIds = WORKSPACE_ROUTES.filter((r) => r.path.includes(":"));
    expect(routesWithIds.length).toBeGreaterThan(20);

    for (const route of routesWithIds) {
      const url = `/api/w/${a.workspace.slug}${fillPath(route.path, b.ids)}`;
      const res = await send(a.owner, route.method, url, validBody(routeKey(route), a));
      expect({ route: routeKey(route), status: res.status }).toEqual({ route: routeKey(route), status: 404 });
    }
    expect(await snapshot(b.workspace.id)).toBe(beforeB);
  });

  it("returns 404 when a request body references another workspace's records", async () => {
    const beforeA = await snapshot(a.workspace.id);
    const beforeB = await snapshot(b.workspace.id);
    const base = `/api/w/${a.workspace.slug}`;
    const issues = `${base}/projects/${a.project.id}/issues`;

    const cases: [string, string, string, object][] = [
      ["create issue with B status", "post", issues, { title: "x", statusId: b.project.todo }],
      ["create issue with B sprint", "post", issues, { title: "x", sprintId: b.sprint.id }],
      ["create issue assigned to B member", "post", issues, { title: "x", assigneeId: b.member.id }],
      ["assign issue to B member", "patch", `${base}/issues/${a.issue.id}`, { assigneeId: b.member.id }],
      ["move issue to B status", "post", `${base}/issues/${a.issue.id}/move`, { statusId: b.project.inProgress }],
      [
        "position issue next to B issue",
        "post",
        `${base}/issues/${a.other.id}/move`,
        { statusId: a.project.todo, prevIssueId: b.other.id },
      ],
      [
        "position issue before B issue",
        "post",
        `${base}/issues/${a.other.id}/move`,
        { statusId: a.project.todo, nextIssueId: b.other.id },
      ],
      ["put issue into B sprint", "post", `${base}/issues/${a.issue.id}/sprint`, { sprintId: b.sprint.id }],
      [
        "reorder A workflow with a B status",
        "post",
        `${base}/projects/${a.project.id}/workflow/statuses/reorder`,
        { statusIds: [a.project.todo, a.project.inProgress, a.project.inReview, b.project.done] },
      ],
      [
        "allow a transition into a B status",
        "patch",
        `${base}/projects/${a.project.id}/workflow/transitions`,
        { transitions: [{ fromStatusId: a.project.todo, toStatusId: b.project.done }] },
      ],
      [
        "delete A status moving its issues into a B status",
        "delete",
        `${base}/workflow-statuses/${a.project.todo}?moveToStatusId=${b.project.todo}`,
        {},
      ],
    ];

    for (const [name, method, url, body] of cases) {
      const res = await send(a.owner, method, url, body);
      expect({ name, status: res.status }).toEqual({ name, status: 404 });
    }

    // Completing an A sprint while carrying issues into a B sprint.
    await a.owner.agent.post(`${base}/sprints/${a.sprint.id}/start`).send({}).expect(200);
    const afterStart = await snapshot(a.workspace.id);
    const complete = await a.owner.agent
      .post(`${base}/sprints/${a.sprint.id}/complete`)
      .send({ moveOpenIssuesTo: b.nextSprint.id });
    expect(complete.status).toBe(404);

    expect(await snapshot(a.workspace.id)).toBe(afterStart);
    expect(afterStart).not.toBe(beforeA); // only the sprint start changed A
    expect(await snapshot(b.workspace.id)).toBe(beforeB);
  });

  it("does not leak another workspace's records through filters", async () => {
    const base = `/api/w/${a.workspace.slug}`;
    const bySprint = await a.owner.agent.get(`${base}/projects/${a.project.id}/issues`).query({ sprintId: b.sprint.id });
    expect(bySprint.status).toBe(200);
    expect(bySprint.body.data).toEqual([]);

    const audit = await a.owner.agent.get(`${base}/audit-log`).query({ entityId: b.issue.id });
    expect(audit.status).toBe(200);
    expect(audit.body.data).toEqual([]);

    const allAudit = await a.owner.agent.get(`${base}/audit-log`).query({ limit: 200 });
    const ownIds = new Set((await prisma.auditLog.findMany({ where: { workspaceId: a.workspace.id } })).map((r) => r.id));
    expect(allAudit.body.data.every((r: { id: string }) => ownIds.has(r.id))).toBe(true);

    const members = await a.owner.agent.get(`${base}/members`);
    expect(members.body.data.map((m: { userId: string }) => m.userId).sort()).toEqual([a.owner.id, a.member.id].sort());
  });
});

describe("tenant-scoped Prisma client", () => {
  it("scopes reads, updates, deletes and creates to one workspace", async () => {
    const alice = await registerUser("Alice");
    const bob = await registerUser("Bob");
    const a = await buildTenant("Alpha", "ALP", alice, await registerUser("A2"));
    const b = await buildTenant("Beta", "BET", bob, await registerUser("B2"));
    const db = tenantClient(prisma, a.workspace.id);

    expect(await db.issue.findUnique({ where: { id: b.issue.id } })).toBeNull();
    expect(await db.issue.findFirst({ where: { key: "BET-1" } })).toBeNull();
    expect(await db.issue.count()).toBe(2);
    expect((await db.project.findMany()).map((p) => p.key)).toEqual(["ALP"]);

    await expect(db.issue.update({ where: { id: b.issue.id }, data: { title: "x" } })).rejects.toMatchObject({
      code: "P2025",
    });
    await expect(db.sprint.delete({ where: { id: b.sprint.id } })).rejects.toMatchObject({ code: "P2025" });

    const touched = await db.issue.updateMany({ data: { priority: "LOW" } });
    expect(touched.count).toBe(2);
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: b.issue.id } })).priority).toBe("MEDIUM");

    await expect(
      db.board.create({ data: { workspaceId: b.workspace.id, projectId: b.project.id, name: "x" } }),
    ).rejects.toBeInstanceOf(TenantScopeError);

    // Inside an interactive transaction the scope still applies.
    await db.$transaction(async (tx) => {
      expect(await tx.issue.findUnique({ where: { id: b.issue.id } })).toBeNull();
    });
  });

  it("rejects cross-workspace references at database level (compound foreign keys)", async () => {
    const alice = await registerUser("Alice");
    const bob = await registerUser("Bob");
    const a = await buildTenant("Alpha", "ALP", alice, await registerUser("A2"));
    const b = await buildTenant("Beta", "BET", bob, await registerUser("B2"));

    // Unscoped client on purpose: even code that bypasses the extension cannot link tenants.
    const attempts = [
      prisma.issue.update({ where: { id: a.issue.id }, data: { sprintId: b.sprint.id } }),
      prisma.issue.update({ where: { id: a.issue.id }, data: { statusId: b.project.todo } }),
      prisma.issue.update({ where: { id: a.issue.id }, data: { assigneeId: b.member.id } }),
      prisma.board.create({ data: { workspaceId: a.workspace.id, projectId: b.project.id, name: "x" } }),
      prisma.sprint.create({ data: { workspaceId: a.workspace.id, projectId: b.project.id, name: "x" } }),
    ];
    for (const attempt of attempts) {
      const error = await attempt.then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe("P2003");
    }
  });
});
