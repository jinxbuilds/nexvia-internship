import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { addMember, createIssue, registerUser, setupWorkspace } from "./helpers.js";

type Workflow = {
  id: string;
  statuses: { id: string; name: string; category: string; position: number }[];
  transitions: { fromStatusId: string; toStatusId: string }[];
};

async function auditActions(workspaceId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { workspaceId, entityType: "workflow" },
    orderBy: { createdAt: "asc" },
  });
  return rows;
}

describe("workflow editor", () => {
  it("adds, renames, re-categorises and reorders statuses, auditing each change", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Wf", "WF");
    const wfUrl = `${base}/projects/${project.id}/workflow`;

    const added = await owner.agent.post(`${wfUrl}/statuses`).send({ name: "Blocked", category: "IN_PROGRESS" });
    expect(added.status).toBe(201);
    const blocked = (added.body as Workflow).statuses.find((s) => s.name === "Blocked")!;
    expect(blocked.position).toBe(4);

    const renamed = await owner.agent
      .patch(`${base}/workflow-statuses/${blocked.id}`)
      .send({ name: "On hold", category: "TODO" });
    expect(renamed.status).toBe(200);
    expect((renamed.body as Workflow).statuses.find((s) => s.id === blocked.id)).toMatchObject({
      name: "On hold",
      category: "TODO",
    });

    const order = [project.done, blocked.id, project.inReview, project.inProgress, project.todo];
    const reordered = await owner.agent.post(`${wfUrl}/statuses/reorder`).send({ statusIds: order });
    expect(reordered.status).toBe(200);
    expect((reordered.body as Workflow).statuses.map((s) => s.id)).toEqual(order);

    // The board follows the new order and names immediately.
    const board = await owner.agent.get(`${base}/boards/${project.boardId}`);
    expect(board.status).toBe(200);
    expect(board.body.columns.map((c: { status: { name: string } }) => c.status.name)).toEqual([
      "Done",
      "On hold",
      "In Review",
      "In Progress",
      "To Do",
    ]);

    const audit = await auditActions(workspace.id);
    expect(audit.map((r) => r.action)).toEqual([
      "workflow.status_created",
      "workflow.status_updated",
      "workflow.statuses_reordered",
    ]);
    expect(audit[1]!.before).toEqual({ statusId: blocked.id, name: "Blocked", category: "IN_PROGRESS" });
    expect(audit[1]!.after).toEqual({ statusId: blocked.id, name: "On hold", category: "TODO" });
    expect(audit.every((r) => r.entityId === (added.body as Workflow).id && r.actorId === owner.id)).toBe(true);
  });

  it("new issues start in the first TODO-category status even after a reorder", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("WfFirst", "WFF");
    await owner.agent
      .post(`${base}/projects/${project.id}/workflow/statuses/reorder`)
      .send({ statusIds: [project.done, project.inProgress, project.inReview, project.todo] })
      .expect(200);
    const issue = await createIssue(owner, workspace.slug, project.id);
    expect(issue.statusId).toBe(project.todo);
  });

  it("requires one status per category", async () => {
    const { owner, project, base } = await setupWorkspace("WfCat", "WFC");
    const res = await owner.agent.patch(`${base}/workflow-statuses/${project.done}`).send({ category: "IN_PROGRESS" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("WORKFLOW_CATEGORY_REQUIRED");
    expect(res.body.error.details.missing).toEqual(["DONE"]);

    const del = await owner.agent.delete(`${base}/workflow-statuses/${project.todo}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe("WORKFLOW_CATEGORY_REQUIRED");

    // Nothing was changed by the rejected requests.
    const wf = (await owner.agent.get(`${base}/projects/${project.id}/workflow`)).body as Workflow;
    expect(wf.statuses.map((s) => s.category)).toEqual(["TODO", "IN_PROGRESS", "IN_PROGRESS", "DONE"]);
  });

  it("rejects duplicate names and incomplete reorders", async () => {
    const { owner, project, base } = await setupWorkspace("WfDup", "WFD");
    const dup = await owner.agent
      .post(`${base}/projects/${project.id}/workflow/statuses`)
      .send({ name: "Done", category: "DONE" });
    expect(dup.status).toBe(409);

    const partial = await owner.agent
      .post(`${base}/projects/${project.id}/workflow/statuses/reorder`)
      .send({ statusIds: [project.todo, project.done] });
    expect(partial.status).toBe(400);
  });

  it("enforces an edited transition matrix on the next move", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("WfTr", "WFT");
    const issue = await createIssue(owner, workspace.slug, project.id);

    // Default workflow: To Do -> Done is illegal.
    const illegal = await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.done });
    expect(illegal.status).toBe(409);
    expect(illegal.body.error.code).toBe("ILLEGAL_TRANSITION");

    // Replace the matrix: only To Do -> Done and Done -> To Do.
    const set = await owner.agent.patch(`${base}/projects/${project.id}/workflow/transitions`).send({
      transitions: [
        { fromStatusId: project.todo, toStatusId: project.done },
        { fromStatusId: project.done, toStatusId: project.todo },
        { fromStatusId: project.done, toStatusId: project.todo },
      ],
    });
    expect(set.status).toBe(200);
    expect((set.body as Workflow).transitions).toHaveLength(2);

    await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.done }).expect(200);
    await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.todo }).expect(200);
    // Previously allowed, now removed.
    const removed = await owner.agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.inProgress });
    expect(removed.status).toBe(409);

    const [audit] = (await auditActions(workspace.id)).filter((r) => r.action === "workflow.transitions_updated");
    expect(audit!.after).toEqual({ transitions: ["Done → To Do", "To Do → Done"] });
    expect((audit!.before as { transitions: string[] }).transitions).toContain("To Do → In Progress");
  });

  it("rejects self-loops in the matrix", async () => {
    const { owner, project, base } = await setupWorkspace("WfLoop", "WFL");
    const res = await owner.agent
      .patch(`${base}/projects/${project.id}/workflow/transitions`)
      .send({ transitions: [{ fromStatusId: project.todo, toStatusId: project.todo }] });
    expect(res.status).toBe(400);
  });

  it("deletes a status with issues only when given a target, moving them to the end of it", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("WfDel", "WFX");
    const existing = await createIssue(owner, workspace.slug, project.id, { statusId: project.inProgress });
    const a = await createIssue(owner, workspace.slug, project.id, { statusId: project.inReview });
    const b = await createIssue(owner, workspace.slug, project.id, { statusId: project.inReview });

    const noTarget = await owner.agent.delete(`${base}/workflow-statuses/${project.inReview}`);
    expect(noTarget.status).toBe(400);
    expect(noTarget.body.error).toMatchObject({ code: "MOVE_TARGET_REQUIRED", details: { issueCount: 2 } });

    const self = await owner.agent.delete(
      `${base}/workflow-statuses/${project.inReview}?moveToStatusId=${project.inReview}`,
    );
    expect(self.status).toBe(400);

    const res = await owner.agent.delete(
      `${base}/workflow-statuses/${project.inReview}?moveToStatusId=${project.inProgress}`,
    );
    expect(res.status).toBe(200);
    const wf = res.body as Workflow;
    expect(wf.statuses.map((s) => [s.name, s.position])).toEqual([
      ["To Do", 0],
      ["In Progress", 1],
      ["Done", 2],
    ]);
    expect(wf.transitions.some((t) => t.fromStatusId === project.inReview || t.toStatusId === project.inReview)).toBe(
      false,
    );

    const column = await prisma.issue.findMany({
      where: { statusId: project.inProgress },
      orderBy: [{ rank: "asc" }],
      select: { id: true },
    });
    expect(column.map((i) => i.id)).toEqual([existing.id, a.id, b.id]);

    const [audit] = (await auditActions(workspace.id)).filter((r) => r.action === "workflow.status_deleted");
    expect(audit!.before).toMatchObject({ statusId: project.inReview, name: "In Review" });
    expect(audit!.after).toMatchObject({ movedIssueCount: 2, movedToStatusId: project.inProgress, removedTransitions: 3 });
  });

  it("deletes an empty status without a target", async () => {
    const { owner, project, base } = await setupWorkspace("WfEmpty", "WFE");
    const res = await owner.agent.delete(`${base}/workflow-statuses/${project.inReview}`);
    expect(res.status).toBe(200);
    expect((res.body as Workflow).statuses).toHaveLength(3);
  });

  it("only lets OWNER and ADMIN edit; everyone can read", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("WfRole", "WFR");
    const member = await registerUser("Member");
    const viewer = await registerUser("Viewer");
    await addMember(owner, workspace.slug, member, "MEMBER");
    await addMember(owner, workspace.slug, viewer, "VIEWER");

    for (const user of [member, viewer]) {
      await user.agent.get(`${base}/projects/${project.id}/workflow`).expect(200);
      await user.agent
        .post(`${base}/projects/${project.id}/workflow/statuses`)
        .send({ name: "X", category: "TODO" })
        .expect(403);
      await user.agent
        .patch(`${base}/projects/${project.id}/workflow/transitions`)
        .send({ transitions: [] })
        .expect(403);
      await user.agent.delete(`${base}/workflow-statuses/${project.inReview}`).expect(403);
    }
    expect(await auditActions(workspace.id)).toEqual([]);
  });
});
