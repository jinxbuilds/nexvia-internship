import request from "supertest";
import { expect } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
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

export const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(56, 7)]);

/** Uploads a file through the local storage driver (request + PUT, which also confirms). */
export async function uploadAttachment(
  user: TestUser,
  slug: string,
  issueId: string,
  file: { fileName?: string; contentType?: string; body?: Buffer } = {},
) {
  const body = file.body ?? Buffer.from("hello attachment");
  const res = await user.agent.post(`/api/w/${slug}/issues/${issueId}/attachments`).send({
    fileName: file.fileName ?? "notes.txt",
    contentType: file.contentType ?? "text/plain",
    sizeBytes: body.length,
  });
  expect(res.status).toBe(201);
  const put = await user.agent.put(res.body.upload.url).set("Content-Type", "application/octet-stream").send(body);
  expect(put.status).toBe(200);
  return put.body as { id: string; status: string; fileName: string };
}

/** Owner + workspace + project: the usual starting point of a test. */
export async function setupWorkspace(name = "Acme", key = "PROJ") {
  const owner = await registerUser(`${name} Owner`);
  const workspace = await createWorkspace(owner, name);
  const project = await createProject(owner, workspace.slug, key);
  const base = `/api/w/${workspace.slug}`;
  return { owner, workspace, project, base };
}

/**
 * Puts a workspace on an active Pro subscription directly in the database, for tests about
 * something other than billing that need more than the Free plan's limits.
 */
export async function grantPro(workspaceId: string) {
  await prisma.subscription.create({
    data: { workspaceId, provider: "RAZORPAY", plan: "PRO", status: "active", providerSubscriptionId: `sub_test_${workspaceId.replaceAll("-", "")}` },
  });
}
