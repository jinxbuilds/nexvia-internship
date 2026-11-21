import request from "supertest";
import { expect } from "vitest";
import { createApp } from "../src/app.js";
import type { Role } from "../src/generated/prisma/client.js";

export const app = createApp({ authRateLimit: { windowMs: 60_000, limit: 10_000 } });

export type Agent = ReturnType<typeof request.agent>;

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export const PASSWORD = "correct-horse-battery";

export interface TestUser {
  agent: Agent;
  id: string;
  email: string;
  name: string;
}

/** Registers a user; the returned agent keeps the session cookie. */
export async function registerUser(name = "User"): Promise<TestUser> {
  const agent = request.agent(app);
  const email = `${name.toLowerCase().replace(/\W+/g, "")}.${unique()}@example.test`;
  const res = await agent.post("/api/auth/register").send({ email, name, password: PASSWORD });
  expect(res.status).toBe(201);
  return { agent, id: res.body.id, email, name };
}

export async function createWorkspace(owner: TestUser, name = "Acme") {
  const res = await owner.agent.post("/api/workspaces").send({ name, slug: `${name.toLowerCase()}-${unique()}` });
  expect(res.status).toBe(201);
  return res.body as { id: string; slug: string; name: string };
}

export async function addMember(owner: TestUser, slug: string, user: TestUser, role: Role) {
  const res = await owner.agent.post(`/api/w/${slug}/members`).send({ email: user.email, role });
  expect(res.status).toBe(201);
}

export async function createProject(user: TestUser, slug: string, key = "PROJ") {
  const res = await user.agent.post(`/api/w/${slug}/projects`).send({ key, name: `${key} project` });
  expect(res.status).toBe(201);
  const wf = await user.agent.get(`/api/w/${slug}/projects/${res.body.id}/workflow`);
  expect(wf.status).toBe(200);
  const statuses = wf.body.statuses as { id: string; name: string }[];
  const status = (name: string) => statuses.find((s) => s.name === name)!.id;
  const boards = await user.agent.get(`/api/w/${slug}/projects/${res.body.id}/boards`);
  return {
    id: res.body.id as string,
    key: res.body.key as string,
    workflowId: wf.body.id as string,
    boardId: boards.body.data[0].id as string,
    todo: status("To Do"),
    inProgress: status("In Progress"),
    inReview: status("In Review"),
    done: status("Done"),
  };
}

export async function createIssue(user: TestUser, slug: string, projectId: string, body: Record<string, unknown> = {}) {
  const res = await user.agent
    .post(`/api/w/${slug}/projects/${projectId}/issues`)
    .send({ title: `Issue ${unique()}`, ...body });
  expect(res.status).toBe(201);
  return res.body as { id: string; key: string; rank: string; statusId: string; sprintId: string | null };
}

export async function createSprint(user: TestUser, slug: string, projectId: string, name = "Sprint 1") {
  const res = await user.agent.post(`/api/w/${slug}/projects/${projectId}/sprints`).send({ name });
  expect(res.status).toBe(201);
  return res.body as { id: string; state: string };
}

/** Owner + workspace + project: the usual starting point of a test. */
export async function setupWorkspace(name = "Acme", key = "PROJ") {
  const owner = await registerUser(`${name} Owner`);
  const workspace = await createWorkspace(owner, name);
  const project = await createProject(owner, workspace.slug, key);
  const base = `/api/w/${workspace.slug}`;
  return { owner, workspace, project, base };
}
