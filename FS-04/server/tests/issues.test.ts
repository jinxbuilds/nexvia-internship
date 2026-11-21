import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { addMember, createIssue, createSprint, registerUser, setupWorkspace } from "./helpers.js";

const auditFor = (entityId: string) =>
  prisma.auditLog.findMany({ where: { entityId }, orderBy: { id: "asc" } });

describe("issues", () => {
  it("numbers issues per project and appends them to the first column", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Keys", "KEY");
    const a = await createIssue(owner, workspace.slug, project.id);
    const b = await createIssue(owner, workspace.slug, project.id);
    expect([a.key, b.key]).toEqual(["KEY-1", "KEY-2"]);
    expect(a.statusId).toBe(project.todo);
    expect(a.rank < b.rank).toBe(true);

    const detail = await owner.agent.get(`${base}/issues/${a.id}`);
    expect(detail.body).toMatchObject({ key: "KEY-1", reporter: { id: owner.id }, status: { name: "To Do" } });
    expect((await auditFor(a.id)).map((e) => e.action)).toEqual(["issue.created"]);
  });

  it("validates status, sprint and assignee on create", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Validate", "VAL");
    const outsider = await registerUser("Outsider");
    const dev = await registerUser("Dev");
    await addMember(owner, workspace.slug, dev, "MEMBER");

    const url = `${base}/projects/${project.id}/issues`;
    expect((await owner.agent.post(url).send({ title: "" })).status).toBe(400);
    expect((await owner.agent.post(url).send({ title: "x", assigneeId: outsider.id })).status).toBe(404);

    const ok = await owner.agent.post(url).send({ title: "x", assigneeId: dev.id, storyPoints: 5, type: "BUG" });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ assignee: { id: dev.id, name: "Dev" }, storyPoints: 5, type: "BUG" });

    // A status from another project of the same workspace is rejected too.
    const other = await owner.agent.post(`${base}/projects`).send({ key: "OTH", name: "Other" });
    const otherWf = await owner.agent.get(`${base}/projects/${other.body.id}/workflow`);
    expect((await owner.agent.post(url).send({ title: "x", statusId: otherWf.body.statuses[0].id })).status).toBe(404);
  });

  it("lists issues with filters", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Filter", "FIL");
    const sprint = await createSprint(owner, workspace.slug, project.id);
    await createIssue(owner, workspace.slug, project.id, { title: "Login bug", type: "BUG", sprintId: sprint.id });
    await createIssue(owner, workspace.slug, project.id, { title: "Signup form" });
    await createIssue(owner, workspace.slug, project.id, { title: "Logout", statusId: project.inProgress });

    const url = `${base}/projects/${project.id}/issues`;
    expect((await owner.agent.get(url)).body.total).toBe(3);
    expect((await owner.agent.get(url).query({ backlog: "true" })).body.total).toBe(2);
    expect((await owner.agent.get(url).query({ sprintId: sprint.id })).body.data[0].title).toBe("Login bug");
    expect((await owner.agent.get(url).query({ type: "BUG" })).body.total).toBe(1);
    expect((await owner.agent.get(url).query({ statusId: project.inProgress })).body.total).toBe(1);
    expect((await owner.agent.get(url).query({ q: "log" })).body.total).toBe(2);
    expect((await owner.agent.get(url).query({ q: "fil-2" })).body.data[0].title).toBe("Signup form");
    expect((await owner.agent.get(url).query({ limit: 1 })).body.data).toHaveLength(1);
  });

  it("updates fields and records only the changes in the audit log", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Patch", "PAT");
    const issue = await createIssue(owner, workspace.slug, project.id, { title: "Old" });

    const res = await owner.agent
      .patch(`${base}/issues/${issue.id}`)
      .send({ title: "New", priority: "HIGH", statusId: project.done });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: "New", priority: "HIGH", statusId: project.todo });

    const update = (await auditFor(issue.id)).find((e) => e.action === "issue.updated");
    expect(update?.before).toEqual({ title: "Old", priority: "MEDIUM" });
    expect(update?.after).toEqual({ title: "New", priority: "HIGH" });
  });

  it("deletes issues (admins only)", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Delete", "DEL");
    const dev = await registerUser("Dev");
    await addMember(owner, workspace.slug, dev, "MEMBER");
    const issue = await createIssue(owner, workspace.slug, project.id);

    expect((await dev.agent.delete(`${base}/issues/${issue.id}`)).status).toBe(403);
    expect((await owner.agent.delete(`${base}/issues/${issue.id}`)).status).toBe(204);
    expect((await owner.agent.get(`${base}/issues/${issue.id}`)).status).toBe(404);
    expect((await auditFor(issue.id)).map((e) => e.action)).toContain("issue.deleted");
  });
});

describe("moving issues", () => {
  it("moves along an allowed transition and writes an audit entry", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Move", "MOV");
    const issue = await createIssue(owner, workspace.slug, project.id);

    const res = await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.inProgress });
    expect(res.status).toBe(200);
    expect(res.body.statusId).toBe(project.inProgress);

    const entry = (await auditFor(issue.id)).find((e) => e.action === "issue.transitioned");
    expect(entry?.before).toMatchObject({ status: "To Do" });
    expect(entry?.after).toMatchObject({ status: "In Progress" });
  });

  it("rejects an illegal transition with 409 and changes nothing", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Illegal", "ILL");
    const issue = await createIssue(owner, workspace.slug, project.id);

    const res = await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.done });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ILLEGAL_TRANSITION");

    const after = await prisma.issue.findUniqueOrThrow({ where: { id: issue.id } });
    expect(after.statusId).toBe(project.todo);
    expect(after.rank).toBe(issue.rank);
    expect((await auditFor(issue.id)).map((e) => e.action)).toEqual(["issue.created"]);
  });

  it("reorders within a column using the neighbouring cards", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Rank", "RNK");
    const a = await createIssue(owner, workspace.slug, project.id);
    const b = await createIssue(owner, workspace.slug, project.id);
    const c = await createIssue(owner, workspace.slug, project.id);
    const url = `${base}/projects/${project.id}/issues`;
    const order = async () => (await owner.agent.get(url)).body.data.map((i: { id: string }) => i.id);

    // c between a and b
    await owner.agent.post(`${base}/issues/${c.id}/move`).send({ statusId: project.todo, prevIssueId: a.id, nextIssueId: b.id }).expect(200);
    expect(await order()).toEqual([a.id, c.id, b.id]);

    // b to the top (only nextIssueId given)
    await owner.agent.post(`${base}/issues/${b.id}/move`).send({ statusId: project.todo, nextIssueId: a.id }).expect(200);
    expect(await order()).toEqual([b.id, a.id, c.id]);

    // a after b (only prevIssueId given) keeps c after it
    await owner.agent.post(`${base}/issues/${a.id}/move`).send({ statusId: project.todo, prevIssueId: c.id }).expect(200);
    expect(await order()).toEqual([b.id, c.id, a.id]);

    expect((await auditFor(a.id)).map((e) => e.action)).toContain("issue.reordered");
  });

  it("validates neighbours", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Neigh", "NEI");
    const a = await createIssue(owner, workspace.slug, project.id);
    const b = await createIssue(owner, workspace.slug, project.id, { statusId: project.inProgress });
    const move = (body: object) => owner.agent.post(`${base}/issues/${a.id}/move`).send(body);

    expect((await move({ statusId: project.todo, prevIssueId: a.id })).status).toBe(400);
    expect((await move({ statusId: project.todo, prevIssueId: b.id })).status).toBe(400);
    // c is ranked before d, so "after d and before c" is impossible.
    const c = await createIssue(owner, workspace.slug, project.id);
    const d = await createIssue(owner, workspace.slug, project.id);
    expect((await move({ statusId: project.todo, prevIssueId: d.id, nextIssueId: c.id })).status).toBe(400);
  });
});

describe("sprint membership of issues", () => {
  it("moves issues between sprints and the backlog", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("SprintIssues", "SPI");
    const s1 = await createSprint(owner, workspace.slug, project.id, "S1");
    const s2 = await createSprint(owner, workspace.slug, project.id, "S2");
    const issue = await createIssue(owner, workspace.slug, project.id);
    const set = (sprintId: string | null) => owner.agent.post(`${base}/issues/${issue.id}/sprint`).send({ sprintId });

    expect((await set(s1.id)).body.sprintId).toBe(s1.id);
    expect((await set(s2.id)).body.sprintId).toBe(s2.id);
    expect((await set(null)).body.sprintId).toBeNull();
    const actions = (await auditFor(issue.id)).filter((e) => e.action === "issue.sprint_changed");
    expect(actions).toHaveLength(3);
  });

  it("refuses to add issues to, or take them out of, a completed sprint", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Closed", "CLS");
    const sprint = await createSprint(owner, workspace.slug, project.id);
    const done = await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id });
    await owner.agent.post(`${base}/issues/${done.id}/move`).send({ statusId: project.inProgress }).expect(200);
    await owner.agent.post(`${base}/issues/${done.id}/move`).send({ statusId: project.done }).expect(200);
    await owner.agent.post(`${base}/sprints/${sprint.id}/start`).send({}).expect(200);
    await owner.agent.post(`${base}/sprints/${sprint.id}/complete`).send({}).expect(200);

    const other = await createIssue(owner, workspace.slug, project.id);
    expect((await owner.agent.post(`${base}/issues/${other.id}/sprint`).send({ sprintId: sprint.id })).status).toBe(409);
    expect((await owner.agent.post(`${base}/issues/${done.id}/sprint`).send({ sprintId: null })).status).toBe(409);
    expect(
      (await owner.agent.post(`${base}/projects/${project.id}/issues`).send({ title: "x", sprintId: sprint.id })).status,
    ).toBe(409);
  });
});
