import { describe, expect, it } from "vitest";
import { can, PERMISSIONS } from "../src/auth/permissions.js";
import type { Role } from "../src/generated/prisma/client.js";
import { addMember, createIssue, grantPro, registerUser, setupWorkspace, type TestUser } from "./helpers.js";

describe("permission map", () => {
  it("grants every permission to OWNER and only reads to VIEWER", () => {
    for (const permission of Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]) {
      expect(can("OWNER", permission)).toBe(true);
      expect(can("VIEWER", permission)).toBe(permission.endsWith(":read") && permission !== "audit:read");
    }
  });
});

describe("permissions in the workspace response", () => {
  it("returns exactly the permissions of the caller's role", async () => {
    const { owner, workspace, base } = await setupWorkspace("Perms", "PRM");
    const expectedFor = (role: Role) => (Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]).filter((p) => can(role, p));

    const ownerRes = await owner.agent.get(base);
    expect(ownerRes.body.role).toBe("OWNER");
    expect(ownerRes.body.permissions).toEqual(expectedFor("OWNER"));

    for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const) {
      const user = await registerUser(role);
      await addMember(owner, workspace.slug, user, role);
      const res = await user.agent.get(base);
      expect(res.body.role).toBe(role);
      expect(res.body.permissions).toEqual(expectedFor(role));
    }
  });

  it("gives VIEWER read permissions only and MEMBER issue writes but no deletes", async () => {
    const { owner, workspace, base } = await setupWorkspace("Perms2", "PRN");
    const viewer = await registerUser("Viewer");
    const member = await registerUser("Member");
    await addMember(owner, workspace.slug, viewer, "VIEWER");
    await addMember(owner, workspace.slug, member, "MEMBER");

    const v = (await viewer.agent.get(base)).body.permissions as string[];
    expect(v.every((p) => p.endsWith(":read"))).toBe(true);
    expect(v).not.toContain("audit:read");

    const m = (await member.agent.get(base)).body.permissions as string[];
    expect(m).toContain("issue:write");
    expect(m).not.toContain("issue:delete");
    expect(m).not.toContain("member:manage");
  });
});

/**
 * Exercises one representative endpoint per permission with each role and
 * checks the HTTP outcome (allowed -> 2xx, denied -> 403).
 */
describe("RBAC over HTTP", () => {
  async function setup() {
    const ctx = await setupWorkspace("Rbac", "RB");
    // Owner and admin each create a project here; the Free plan's 2-project limit is not under test.
    await grantPro(ctx.workspace.id);
    const users = {} as Record<Role, TestUser>;
    users.OWNER = ctx.owner;
    for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const) {
      users[role] = await registerUser(role);
      await addMember(ctx.owner, ctx.workspace.slug, users[role], role);
    }
    return { ...ctx, users };
  }

  const expected: Record<string, Role[]> = {
    readIssues: ["OWNER", "ADMIN", "MEMBER", "VIEWER"],
    createIssue: ["OWNER", "ADMIN", "MEMBER"],
    moveIssue: ["OWNER", "ADMIN", "MEMBER"],
    deleteIssue: ["OWNER", "ADMIN"],
    createProject: ["OWNER", "ADMIN"],
    createBoard: ["OWNER", "ADMIN"],
    createSprint: ["OWNER", "ADMIN"],
    editWorkflow: ["OWNER", "ADMIN"],
    readAudit: ["OWNER", "ADMIN"],
    renameWorkspace: ["OWNER"],
  };

  it("allows and denies each action according to the role", async () => {
    const { owner, workspace, project, base, users } = await setup();
    const roles: Role[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

    for (const role of roles) {
      const agent = users[role].agent;
      const issue = await createIssue(owner, workspace.slug, project.id);

      const results: Record<string, number> = {
        readIssues: (await agent.get(`${base}/projects/${project.id}/issues`)).status,
        createIssue: (await agent.post(`${base}/projects/${project.id}/issues`).send({ title: "x" })).status,
        moveIssue: (await agent.post(`${base}/issues/${issue.id}/move`).send({ statusId: project.inProgress })).status,
        deleteIssue: (await agent.delete(`${base}/issues/${issue.id}`)).status,
        createProject: (await agent.post(`${base}/projects`).send({ key: `K${role.slice(0, 3)}`, name: "x" })).status,
        createBoard: (await agent.post(`${base}/projects/${project.id}/boards`).send({ name: "b" })).status,
        createSprint: (await agent.post(`${base}/projects/${project.id}/sprints`).send({ name: "s" })).status,
        editWorkflow: (await agent.patch(`${base}/workflow-statuses/${project.inReview}`).send({ name: `Review ${role}` }))
          .status,
        readAudit: (await agent.get(`${base}/audit-log`)).status,
        renameWorkspace: (await agent.patch(base).send({ name: `Rbac ${role}` })).status,
      };

      for (const [action, status] of Object.entries(results)) {
        const allowed = expected[action]!.includes(role);
        expect({ role, action, status: allowed ? status < 300 : status }).toEqual({
          role,
          action,
          status: allowed ? true : 403,
        });
      }
    }
  });
});
