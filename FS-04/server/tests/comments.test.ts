import { describe, expect, it } from "vitest";
import type { Role } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { addMember, createIssue, registerUser, setupWorkspace, type TestUser } from "./helpers.js";

type Comment = { id: string; body: string; editedAt: string | null; author: { id: string; name: string } };

async function setup() {
  const ctx = await setupWorkspace("Cmt", "CMT");
  const users = { OWNER: ctx.owner } as Record<Role, TestUser>;
  for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const) {
    users[role] = await registerUser(role);
    await addMember(ctx.owner, ctx.workspace.slug, users[role], role);
  }
  const issue = await createIssue(ctx.owner, ctx.workspace.slug, ctx.project.id);
  const url = `${ctx.base}/issues/${issue.id}/comments`;
  return { ...ctx, users, issue, url };
}

describe("comments", () => {
  it("creates, edits (marking edited) and lists comments with the author", async () => {
    const { owner, base, url, workspace } = await setup();
    const created = await owner.agent.post(url).send({ body: "  **Hello**  " });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ body: "**Hello**", editedAt: null, author: { id: owner.id } });

    const edited = await owner.agent.patch(`${base}/comments/${created.body.id}`).send({ body: "Hello again" });
    expect(edited.status).toBe(200);
    expect(edited.body.body).toBe("Hello again");
    expect(edited.body.editedAt).not.toBeNull();

    // Saving the same text again is not an edit.
    const same = await owner.agent.patch(`${base}/comments/${created.body.id}`).send({ body: "Hello again" });
    expect(same.body.editedAt).toBe(edited.body.editedAt);

    const audit = await prisma.auditLog.findMany({
      where: { workspaceId: workspace.id, entityType: "comment" },
      orderBy: { createdAt: "asc" },
    });
    expect(audit.map((a) => a.action)).toEqual(["comment.created", "comment.updated"]);
    expect(audit[1]!.before).toMatchObject({ body: "**Hello**" });
    expect(audit[1]!.after).toMatchObject({ body: "Hello again" });
  });

  it("validates the body", async () => {
    const { owner, url } = await setup();
    expect((await owner.agent.post(url).send({ body: "   " })).status).toBe(400);
    expect((await owner.agent.post(url).send({ body: "x".repeat(10_001) })).status).toBe(400);
  });

  it("paginates newest first with a cursor", async () => {
    const { owner, url } = await setup();
    const bodies: string[] = [];
    for (let i = 1; i <= 5; i++) {
      bodies.push(`c${i}`);
      await owner.agent.post(url).send({ body: `c${i}` }).expect(201);
    }
    const first = await owner.agent.get(url).query({ limit: 2 });
    expect(first.body.data.map((c: Comment) => c.body)).toEqual(["c5", "c4"]);
    const second = await owner.agent.get(url).query({ limit: 2, cursor: first.body.nextCursor });
    expect(second.body.data.map((c: Comment) => c.body)).toEqual(["c3", "c2"]);
    const third = await owner.agent.get(url).query({ limit: 2, cursor: second.body.nextCursor });
    expect(third.body.data.map((c: Comment) => c.body)).toEqual(["c1"]);
    expect(third.body.nextCursor).toBeNull();

    expect((await owner.agent.get(url).query({ cursor: "not-a-cursor" })).status).toBe(400);
  });

  it("applies the per-role rules", async () => {
    const { users, base, url } = await setup();
    const roles: Role[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

    // Everyone can read.
    for (const role of roles) expect((await users[role].agent.get(url)).status).toBe(200);

    // Contributors can create; viewers cannot.
    const own: Partial<Record<Role, string>> = {};
    for (const role of roles) {
      const res = await users[role].agent.post(url).send({ body: `by ${role}` });
      expect({ role, status: res.status }).toEqual({ role, status: role === "VIEWER" ? 403 : 201 });
      if (res.status === 201) own[role] = res.body.id;
    }

    // Nobody edits someone else's comment, not even the owner.
    for (const role of ["OWNER", "ADMIN"] as const) {
      const res = await users[role].agent.patch(`${base}/comments/${own.MEMBER}`).send({ body: "hijack" });
      expect({ role, status: res.status }).toEqual({ role, status: 403 });
    }
    expect((await users.MEMBER.agent.patch(`${base}/comments/${own.ADMIN}`).send({ body: "x" })).status).toBe(403);
    expect((await users.VIEWER.agent.patch(`${base}/comments/${own.MEMBER}`).send({ body: "x" })).status).toBe(403);

    // A member cannot delete another person's comment; a viewer cannot delete anything.
    expect((await users.MEMBER.agent.delete(`${base}/comments/${own.OWNER}`)).status).toBe(403);
    expect((await users.VIEWER.agent.delete(`${base}/comments/${own.MEMBER}`)).status).toBe(403);

    // Members delete their own; admins and owners delete anyone's.
    expect((await users.MEMBER.agent.delete(`${base}/comments/${own.MEMBER}`)).status).toBe(204);
    expect((await users.ADMIN.agent.delete(`${base}/comments/${own.OWNER}`)).status).toBe(204);
    expect((await users.OWNER.agent.delete(`${base}/comments/${own.ADMIN}`)).status).toBe(204);
    expect((await users.OWNER.agent.delete(`${base}/comments/${own.ADMIN}`)).status).toBe(404);

    const remaining = (await users.VIEWER.agent.get(url)).body.data as Comment[];
    expect(remaining).toEqual([]);
  });

  it("audits deletions with the deleted text and removes comments with their issue", async () => {
    const { owner, users, base, url, issue, workspace } = await setup();
    const res = await users.MEMBER.agent.post(url).send({ body: "temporary" });
    await owner.agent.delete(`${base}/comments/${res.body.id}`).expect(204);
    const deleted = await prisma.auditLog.findFirst({ where: { workspaceId: workspace.id, action: "comment.deleted" } });
    expect(deleted).toMatchObject({ actorId: owner.id, entityId: res.body.id });
    expect(deleted!.before).toMatchObject({ authorId: users.MEMBER.id, body: "temporary" });

    await owner.agent.post(url).send({ body: "will go with the issue" }).expect(201);
    await owner.agent.delete(`${base}/issues/${issue.id}`).expect(204);
    expect(await prisma.comment.count({ where: { issueId: issue.id } })).toBe(0);
    expect((await owner.agent.get(url)).status).toBe(404);
  });
});
