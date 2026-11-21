import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { addMember, createIssue, createWorkspace, registerUser, setupWorkspace } from "./helpers.js";

describe("workspaces", () => {
  it("creates a workspace with the creator as OWNER and lists it", async () => {
    const user = await registerUser("Founder");
    const res = await user.agent.post("/api/workspaces").send({ name: "Globex Corp" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Globex Corp", slug: "globex-corp", role: "OWNER" });

    const list = await user.agent.get("/api/workspaces");
    expect(list.body.data).toEqual([expect.objectContaining({ slug: "globex-corp", role: "OWNER" })]);

    const audit = await prisma.auditLog.findFirst({ where: { workspaceId: res.body.id } });
    expect(audit?.action).toBe("workspace.created");
  });

  it("rejects a taken slug and generates a unique one when none is given", async () => {
    const a = await registerUser("A");
    const b = await registerUser("B");
    await a.agent.post("/api/workspaces").send({ name: "Same Name", slug: "same-name" }).expect(201);

    const taken = await b.agent.post("/api/workspaces").send({ name: "Other", slug: "same-name" });
    expect(taken.status).toBe(409);

    const auto = await b.agent.post("/api/workspaces").send({ name: "Same Name" });
    expect(auto.status).toBe(201);
    expect(auto.body.slug).toMatch(/^same-name-[0-9a-f]{6}$/);

    const invalid = await b.agent.post("/api/workspaces").send({ name: "Bad", slug: "Not A Slug!" });
    expect(invalid.status).toBe(400);
  });

  it("hides workspaces from non-members with 404", async () => {
    const { workspace } = await setupWorkspace("Hidden");
    const outsider = await registerUser("Outsider");
    expect((await outsider.agent.get(`/api/w/${workspace.slug}`)).status).toBe(404);
    expect((await outsider.agent.get(`/api/w/does-not-exist`)).status).toBe(404);
  });

  it("lets only the owner rename or delete the workspace", async () => {
    const { owner, workspace, base } = await setupWorkspace("Renamable");
    const admin = await registerUser("Admin");
    await addMember(owner, workspace.slug, admin, "ADMIN");

    expect((await admin.agent.patch(base).send({ name: "Nope" })).status).toBe(403);
    expect((await admin.agent.delete(base)).status).toBe(403);

    const renamed = await owner.agent.patch(base).send({ name: "Renamed" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Renamed");

    expect((await owner.agent.delete(base)).status).toBe(204);
    expect(await prisma.workspace.findUnique({ where: { id: workspace.id } })).toBeNull();
    expect(await prisma.project.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });
});

describe("members", () => {
  it("adds a registered user by email and lists members", async () => {
    const { owner, workspace, base } = await setupWorkspace("Team");
    const dev = await registerUser("Dev");

    const added = await owner.agent.post(`${base}/members`).send({ email: dev.email.toUpperCase(), role: "MEMBER" });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ userId: dev.id, role: "MEMBER" });

    const list = await dev.agent.get(`${base}/members`);
    expect(list.status).toBe(200);
    expect(list.body.data.map((m: { userId: string }) => m.userId).sort()).toEqual([owner.id, dev.id].sort());

    expect((await owner.agent.post(`${base}/members`).send({ email: dev.email })).status).toBe(409);
    expect((await owner.agent.post(`${base}/members`).send({ email: "nobody@example.test" })).status).toBe(404);
    expect(workspace.slug).toBeTruthy();
  });

  it("enforces who may manage members and owner roles", async () => {
    const { owner, workspace, base } = await setupWorkspace("Roles");
    const admin = await registerUser("Admin");
    const member = await registerUser("Member");
    const newbie = await registerUser("Newbie");
    await addMember(owner, workspace.slug, admin, "ADMIN");
    await addMember(owner, workspace.slug, member, "MEMBER");

    // MEMBER cannot manage members.
    expect((await member.agent.post(`${base}/members`).send({ email: newbie.email })).status).toBe(403);
    expect((await member.agent.patch(`${base}/members/${admin.id}`).send({ role: "VIEWER" })).status).toBe(403);

    // ADMIN can manage non-owners but cannot create or touch owners.
    expect((await admin.agent.post(`${base}/members`).send({ email: newbie.email, role: "OWNER" })).status).toBe(403);
    expect((await admin.agent.patch(`${base}/members/${member.id}`).send({ role: "OWNER" })).status).toBe(403);
    expect((await admin.agent.patch(`${base}/members/${owner.id}`).send({ role: "VIEWER" })).status).toBe(403);
    expect((await admin.agent.delete(`${base}/members/${owner.id}`)).status).toBe(403);
    const demoted = await admin.agent.patch(`${base}/members/${member.id}`).send({ role: "VIEWER" });
    expect(demoted.status).toBe(200);
    expect(demoted.body.role).toBe("VIEWER");

    // OWNER can promote to OWNER.
    expect((await owner.agent.patch(`${base}/members/${admin.id}`).send({ role: "OWNER" })).status).toBe(200);
  });

  it("never leaves a workspace without an owner", async () => {
    const { owner, workspace, base } = await setupWorkspace("Owners");
    expect((await owner.agent.patch(`${base}/members/${owner.id}`).send({ role: "ADMIN" })).status).toBe(409);
    expect((await owner.agent.delete(`${base}/members/${owner.id}`)).status).toBe(409);

    const second = await registerUser("Second");
    await addMember(owner, workspace.slug, second, "OWNER");
    expect((await owner.agent.delete(`${base}/members/${owner.id}`)).status).toBe(204);
    expect((await owner.agent.get(base)).status).toBe(404);
  });

  it("lets any member leave, and unassigns their issues on removal", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Leaving", "LV");
    const viewer = await registerUser("Viewer");
    const dev = await registerUser("Dev");
    await addMember(owner, workspace.slug, viewer, "VIEWER");
    await addMember(owner, workspace.slug, dev, "MEMBER");

    expect((await viewer.agent.delete(`${base}/members/${dev.id}`)).status).toBe(403);
    expect((await viewer.agent.delete(`${base}/members/${viewer.id}`)).status).toBe(204);

    const issue = await createIssue(owner, workspace.slug, project.id, { assigneeId: dev.id });
    expect((await owner.agent.delete(`${base}/members/${dev.id}`)).status).toBe(204);
    const after = await owner.agent.get(`${base}/issues/${issue.id}`);
    expect(after.body.assignee).toBeNull();

    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: workspace.id, entityType: "member" } })).map(
      (a) => a.action,
    );
    expect(actions).toEqual(expect.arrayContaining(["member.left", "member.removed"]));
  });

  it("returns 404 for a user who is not a member", async () => {
    const { owner, base } = await setupWorkspace("Strangers");
    const stranger = await registerUser("Stranger");
    expect((await owner.agent.patch(`${base}/members/${stranger.id}`).send({ role: "ADMIN" })).status).toBe(404);
    expect((await owner.agent.delete(`${base}/members/not-a-uuid`)).status).toBe(404);
  });
});

describe("workspace slug isolation for new workspaces", () => {
  it("does not list other users' workspaces", async () => {
    const a = await registerUser("A");
    const b = await registerUser("B");
    await createWorkspace(a, "Alpha");
    const list = await b.agent.get("/api/workspaces");
    expect(list.body.data).toEqual([]);
  });
});
