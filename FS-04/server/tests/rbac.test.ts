import { describe, expect, it } from "vitest";
import { can, PERMISSIONS } from "../src/auth/permissions.js";
import type { Role } from "../src/generated/prisma/client.js";
import { addMember, createIssue, registerUser, setupWorkspace, type TestUser } from "./helpers.js";

describe("permission map", () => {
  it("grants every permission to OWNER and only reads to VIEWER", () => {
    for (const permission of Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]) {
      expect(can("OWNER", permission)).toBe(true);
      expect(can("VIEWER", permission)).toBe(permission.endsWith(":read") && permission !== "audit:read");
    }
  });
});

/**
 * Exercises one representative endpoint per permission with each role and
 * checks the HTTP outcome (allowed -> 2xx, denied -> 403).
 */
describe("RBAC over HTTP", () => {
  async function setup() {
    const ctx = await setupWorkspace("Rbac", "RB");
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
