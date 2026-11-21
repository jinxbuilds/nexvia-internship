import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { createIssue, createSprint, setupWorkspace } from "./helpers.js";

describe("sprints", () => {
  it("supports create, list, update and delete", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Sprints", "SPR");
    const created = await owner.agent
      .post(`${base}/projects/${project.id}/sprints`)
      .send({ name: "Sprint 1", goal: "Ship login", startDate: "2026-12-01", endDate: "2026-12-14" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "Sprint 1", state: "PLANNED" });

    const bad = await owner.agent
      .post(`${base}/projects/${project.id}/sprints`)
      .send({ name: "x", startDate: "2026-12-14", endDate: "2026-12-01" });
    expect(bad.status).toBe(400);

    const updated = await owner.agent.patch(`${base}/sprints/${created.body.id}`).send({ goal: "Ship signup" });
    expect(updated.body.goal).toBe("Ship signup");
    expect((await owner.agent.patch(`${base}/sprints/${created.body.id}`).send({ endDate: "2026-11-01" })).status).toBe(400);

    const issue = await createIssue(owner, workspace.slug, project.id, { sprintId: created.body.id });
    expect((await owner.agent.delete(`${base}/sprints/${created.body.id}`)).status).toBe(204);
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: issue.id } })).sprintId).toBeNull();

    const list = await owner.agent.get(`${base}/projects/${project.id}/sprints`);
    expect(list.body.data).toEqual([]);
  });

  it("allows only one active sprint per project", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Active", "ACT");
    const s1 = await createSprint(owner, workspace.slug, project.id, "S1");
    const s2 = await createSprint(owner, workspace.slug, project.id, "S2");

    const started = await owner.agent.post(`${base}/sprints/${s1.id}/start`).send({ endDate: "2099-01-01" });
    expect(started.status).toBe(200);
    expect(started.body.state).toBe("ACTIVE");
    expect(started.body.startedAt).toBeTruthy();

    const second = await owner.agent.post(`${base}/sprints/${s2.id}/start`).send({});
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("SPRINT_ALREADY_ACTIVE");
    expect((await owner.agent.post(`${base}/sprints/${s1.id}/start`).send({})).status).toBe(409);

    // The database enforces it too (partial unique index).
    await expect(prisma.sprint.update({ where: { id: s2.id }, data: { state: "ACTIVE" } })).rejects.toThrow();

    const filtered = await owner.agent.get(`${base}/projects/${project.id}/sprints`).query({ state: "ACTIVE" });
    expect(filtered.body.data.map((s: { id: string }) => s.id)).toEqual([s1.id]);
  });

  it("completes a sprint, moving unfinished issues to the backlog", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Complete", "CMP");
    const sprint = await createSprint(owner, workspace.slug, project.id);
    const done = await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id, storyPoints: 3 });
    const open = await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id, storyPoints: 5 });
    await owner.agent.post(`${base}/issues/${done.id}/move`).send({ statusId: project.inProgress }).expect(200);
    await owner.agent.post(`${base}/issues/${done.id}/move`).send({ statusId: project.done }).expect(200);

    expect((await owner.agent.post(`${base}/sprints/${sprint.id}/complete`).send({})).status).toBe(409);
    await owner.agent.post(`${base}/sprints/${sprint.id}/start`).send({}).expect(200);

    const progress = await owner.agent.get(`${base}/sprints/${sprint.id}`);
    expect(progress.body.progress).toEqual({ issues: 2, doneIssues: 1, points: 8, donePoints: 3 });

    const res = await owner.agent.post(`${base}/sprints/${sprint.id}/complete`).send({});
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("COMPLETED");
    expect(res.body.summary).toEqual({ completedIssues: 1, movedIssues: 1, movedTo: null });
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: open.id } })).sprintId).toBeNull();
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: done.id } })).sprintId).toBe(sprint.id);

    // Completed sprints are read-only.
    expect((await owner.agent.patch(`${base}/sprints/${sprint.id}`).send({ name: "x" })).status).toBe(409);
    expect((await owner.agent.delete(`${base}/sprints/${sprint.id}`)).status).toBe(409);
    expect((await owner.agent.post(`${base}/sprints/${sprint.id}/start`).send({})).status).toBe(409);

    const audit = await prisma.auditLog.findMany({ where: { entityId: sprint.id }, orderBy: { id: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["sprint.created", "sprint.started", "sprint.completed"]);
  });

  it("can move unfinished issues into a planned sprint", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Carry", "CAR");
    const current = await createSprint(owner, workspace.slug, project.id, "Current");
    const next = await createSprint(owner, workspace.slug, project.id, "Next");
    const open = await createIssue(owner, workspace.slug, project.id, { sprintId: current.id });
    await owner.agent.post(`${base}/sprints/${current.id}/start`).send({}).expect(200);

    expect(
      (await owner.agent.post(`${base}/sprints/${current.id}/complete`).send({ moveOpenIssuesTo: current.id })).status,
    ).toBe(400);
    const res = await owner.agent.post(`${base}/sprints/${current.id}/complete`).send({ moveOpenIssuesTo: next.id });
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({ movedIssues: 1, movedTo: next.id });
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: open.id } })).sprintId).toBe(next.id);
  });
});
