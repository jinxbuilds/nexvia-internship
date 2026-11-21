import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { createIssue, createSprint, setupWorkspace } from "./helpers.js";

describe("projects", () => {
  it("creates a project with a default workflow and board", async () => {
    const { owner, base } = await setupWorkspace("Proj", "CORE");
    const res = await owner.agent.post(`${base}/projects`).send({ key: "web2", name: "Website" });
    expect(res.status).toBe(201);
    expect(res.body.key).toBe("WEB2");

    const wf = await owner.agent.get(`${base}/projects/${res.body.id}/workflow`);
    expect(wf.body.statuses.map((s: { name: string }) => s.name)).toEqual(["To Do", "In Progress", "In Review", "Done"]);
    expect(wf.body.transitions).toHaveLength(7);

    const boards = await owner.agent.get(`${base}/projects/${res.body.id}/boards`);
    expect(boards.body.data).toEqual([expect.objectContaining({ name: "WEB2 board", kind: "SCRUM" })]);

    const list = await owner.agent.get(`${base}/projects`);
    expect(list.body.data.map((p: { key: string }) => p.key)).toEqual(["CORE", "WEB2"]);
  });

  it("validates keys and rejects duplicates within a workspace", async () => {
    const { owner, base } = await setupWorkspace("Keys", "DUP");
    expect((await owner.agent.post(`${base}/projects`).send({ key: "DUP", name: "Again" })).status).toBe(409);
    expect((await owner.agent.post(`${base}/projects`).send({ key: "1BAD", name: "x" })).status).toBe(400);

    // The same key is fine in another workspace.
    const other = await setupWorkspace("Other", "DUP");
    expect(other.project.key).toBe("DUP");
  });

  it("updates name/description but never the key", async () => {
    const { owner, project, base } = await setupWorkspace("Upd", "UPD");
    const res = await owner.agent
      .patch(`${base}/projects/${project.id}`)
      .send({ name: "Renamed", description: "Desc", key: "NEW" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "Renamed", description: "Desc", key: "UPD" });
    expect((await owner.agent.patch(`${base}/projects/${project.id}`).send({})).status).toBe(400);
  });

  it("deletes a project together with its issues, sprints, boards and workflow", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Del", "DEL");
    const sprint = await createSprint(owner, workspace.slug, project.id);
    await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id });

    expect((await owner.agent.delete(`${base}/projects/${project.id}`)).status).toBe(204);
    expect((await owner.agent.get(`${base}/projects/${project.id}`)).status).toBe(404);
    for (const count of [
      prisma.issue.count({ where: { projectId: project.id } }),
      prisma.sprint.count({ where: { projectId: project.id } }),
      prisma.board.count({ where: { projectId: project.id } }),
      prisma.workflow.count({ where: { projectId: project.id } }),
    ]) {
      expect(await count).toBe(0);
    }
    const audit = await prisma.auditLog.findFirst({ where: { entityId: project.id, action: "project.deleted" } });
    expect(audit).not.toBeNull();
  });
});

describe("boards", () => {
  it("supports board CRUD", async () => {
    const { owner, project, base } = await setupWorkspace("Boards", "BRD");
    const created = await owner.agent.post(`${base}/projects/${project.id}/boards`).send({ name: "Kanban" });
    expect(created.status).toBe(201);
    expect(created.body.kind).toBe("KANBAN");

    const updated = await owner.agent.patch(`${base}/boards/${created.body.id}`).send({ name: "Flow", kind: "SCRUM" });
    expect(updated.body).toMatchObject({ name: "Flow", kind: "SCRUM" });

    expect((await owner.agent.delete(`${base}/boards/${created.body.id}`)).status).toBe(204);
    expect((await owner.agent.get(`${base}/boards/${created.body.id}`)).status).toBe(404);
  });

  it("returns columns per status with issues ordered by rank (kanban)", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Cols", "COL");
    const kanban = await owner.agent.post(`${base}/projects/${project.id}/boards`).send({ name: "K", kind: "KANBAN" });
    const a = await createIssue(owner, workspace.slug, project.id, { title: "A" });
    const b = await createIssue(owner, workspace.slug, project.id, { title: "B" });
    const c = await createIssue(owner, workspace.slug, project.id, { title: "C", statusId: project.inProgress });

    const board = await owner.agent.get(`${base}/boards/${kanban.body.id}`);
    expect(board.status).toBe(200);
    const columns = board.body.columns as { status: { name: string }; issues: { id: string }[] }[];
    expect(columns.map((col) => col.status.name)).toEqual(["To Do", "In Progress", "In Review", "Done"]);
    expect(columns[0]!.issues.map((i) => i.id)).toEqual([a.id, b.id]);
    expect(columns[1]!.issues.map((i) => i.id)).toEqual([c.id]);
    expect(board.body.transitions).toHaveLength(7);
  });

  it("shows only the active sprint on a scrum board", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Scrum", "SCR");
    const sprint = await createSprint(owner, workspace.slug, project.id);
    const inSprint = await createIssue(owner, workspace.slug, project.id, { sprintId: sprint.id });
    await createIssue(owner, workspace.slug, project.id); // backlog

    const before = await owner.agent.get(`${base}/boards/${project.boardId}`);
    expect(before.body.activeSprint).toBeNull();
    expect(before.body.columns.flatMap((c: { issues: unknown[] }) => c.issues)).toHaveLength(0);

    await owner.agent.post(`${base}/sprints/${sprint.id}/start`).send({}).expect(200);
    const after = await owner.agent.get(`${base}/boards/${project.boardId}`);
    expect(after.body.activeSprint.id).toBe(sprint.id);
    expect(after.body.columns.flatMap((c: { issues: { id: string }[] }) => c.issues.map((i) => i.id))).toEqual([
      inSprint.id,
    ]);
  });
});
