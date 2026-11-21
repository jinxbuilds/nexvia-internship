/**
 * Demo data for local development: `npm run db:seed`.
 *
 * Data is created through the same service layer the API uses, so issue keys,
 * ranks, workflow transitions and audit entries are all real. Re-running the
 * seed replaces the previous demo workspaces and demo users (emails ending in
 * @demo.test); nothing else in the database is touched.
 */
import { faker } from "@faker-js/faker";
import argon2 from "argon2";
import { env } from "../src/config/env.js";
import type { Role } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { tenantClient } from "../src/lib/tenant-prisma.js";
import * as issues from "../src/modules/issues/issues.service.js";
import * as projects from "../src/modules/projects/projects.service.js";
import * as sprints from "../src/modules/sprints/sprints.service.js";
import { getForProject } from "../src/modules/workflows/workflows.service.js";
import type { TenantContext } from "../src/types/express.js";

const DEMO_DOMAIN = "demo.test";
const WORKSPACES = [
  { slug: "acme-demo", name: "Acme Demo", projects: [{ key: "WEB", name: "Website Relaunch" }, { key: "API", name: "Platform API" }] },
  { slug: "globex-demo", name: "Globex Demo", projects: [{ key: "MOB", name: "Mobile App" }] },
] as const;
const ISSUES_PER_PROJECT = 40;

if (env.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
const password = process.env.SEED_USER_PASSWORD;
if (!password || password.length < 8) throw new Error("Set SEED_USER_PASSWORD (min 8 chars) in FS-04/.env");

faker.seed(2026);

async function reset() {
  await prisma.workspace.deleteMany({ where: { slug: { in: WORKSPACES.map((w) => w.slug) } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${DEMO_DOMAIN}` } } });
}

async function createUsers(count: number) {
  const passwordHash = await argon2.hash(password!, { type: argon2.argon2id });
  const users = [];
  for (let i = 0; i < count; i++) {
    const firstName = faker.person.firstName();
    const lastName = faker.person.lastName();
    const email = `${firstName}.${lastName}.${i}@${DEMO_DOMAIN}`.toLowerCase().replace(/[^a-z0-9.@]/g, "");
    users.push(await prisma.user.create({ data: { email, name: `${firstName} ${lastName}`, passwordHash } }));
  }
  return users;
}

function contextFor(workspaceId: string, slug: string, userId: string): TenantContext {
  return { userId, workspaceId, workspaceSlug: slug, role: "OWNER", db: tenantClient(prisma, workspaceId) };
}

async function seedProject(ctx: TenantContext, key: string, name: string, assignees: string[]) {
  const project = await projects.create(ctx, { key, name, description: faker.company.catchPhrase() });
  const workflow = await getForProject(ctx.db, project.id);
  const status = Object.fromEntries(workflow.statuses.map((s) => [s.name, s.id]));
  // Paths through the default workflow from "To Do" to each target status.
  const paths: Record<string, string[]> = {
    "To Do": [],
    "In Progress": [status["In Progress"]!],
    "In Review": [status["In Progress"]!, status["In Review"]!],
    Done: [status["In Progress"]!, status["In Review"]!, status["Done"]!],
  };

  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const past = await sprints.create(ctx, project.id, { name: `${key} Sprint 1`, goal: faker.hacker.phrase() });
  const current = await sprints.create(ctx, project.id, { name: `${key} Sprint 2`, goal: faker.hacker.phrase() });
  const next = await sprints.create(ctx, project.id, { name: `${key} Sprint 3`, goal: faker.hacker.phrase() });

  const plan: { sprintId: string | null; target: () => string }[] = [];
  for (let i = 0; i < ISSUES_PER_PROJECT; i++) {
    const bucket = i % 4;
    if (bucket === 0) plan.push({ sprintId: past.id, target: () => faker.helpers.weightedArrayElement([{ value: "Done", weight: 8 }, { value: "In Progress", weight: 2 }]) });
    else if (bucket === 1) plan.push({ sprintId: current.id, target: () => faker.helpers.arrayElement(["To Do", "In Progress", "In Review", "Done"]) });
    else if (bucket === 2) plan.push({ sprintId: next.id, target: () => "To Do" });
    else plan.push({ sprintId: null, target: () => "To Do" });
  }

  for (const item of plan) {
    const issue = await issues.create(ctx, project.id, {
      title: faker.hacker.phrase().replace(/\.$/, ""),
      description: faker.lorem.paragraph(),
      type: faker.helpers.weightedArrayElement([
        { value: "STORY" as const, weight: 4 },
        { value: "TASK" as const, weight: 4 },
        { value: "BUG" as const, weight: 2 },
      ]),
      priority: faker.helpers.arrayElement(["LOWEST", "LOW", "MEDIUM", "HIGH", "HIGHEST"] as const),
      storyPoints: faker.helpers.arrayElement([1, 2, 3, 5, 8, 13]),
      assigneeId: faker.helpers.maybe(() => faker.helpers.arrayElement(assignees), { probability: 0.8 }),
      sprintId: item.sprintId ?? undefined,
    });
    for (const statusId of paths[item.target()]!) {
      await issues.move(ctx, issue.id, { statusId });
    }
  }

  // Sprint 1 ran two weeks ago and is complete; unfinished work carries over to Sprint 2.
  await sprints.start(ctx, past.id, { startDate: new Date(now - 21 * day), endDate: new Date(now - 7 * day) });
  await sprints.complete(ctx, past.id, current.id);
  await sprints.start(ctx, current.id, { startDate: new Date(now - 6 * day), endDate: new Date(now + 8 * day) });
  await sprints.update(ctx, next.id, { startDate: new Date(now + 9 * day), endDate: new Date(now + 23 * day) });
}

async function main() {
  await reset();
  const users = await createUsers(9);
  const roster: { slug: string; members: [number, Role][] }[] = [
    { slug: "acme-demo", members: [[0, "OWNER"], [1, "ADMIN"], [2, "MEMBER"], [3, "MEMBER"], [4, "MEMBER"], [5, "VIEWER"]] },
    { slug: "globex-demo", members: [[6, "OWNER"], [7, "ADMIN"], [8, "MEMBER"], [2, "MEMBER"]] },
  ];

  for (const ws of WORKSPACES) {
    const members = roster.find((r) => r.slug === ws.slug)!.members;
    const owner = users[members[0]![0]]!;
    const workspace = await prisma.workspace.create({ data: { name: ws.name, slug: ws.slug } });
    await prisma.membership.createMany({
      data: members.map(([index, role]) => ({ workspaceId: workspace.id, userId: users[index]!.id, role })),
    });

    const ctx = contextFor(workspace.id, ws.slug, owner.id);
    const assignees = members.filter(([, role]) => role !== "VIEWER").map(([index]) => users[index]!.id);
    for (const p of ws.projects) await seedProject(ctx, p.key, p.name, assignees);
  }

  const summary = await prisma.membership.findMany({
    where: { workspace: { slug: { in: WORKSPACES.map((w) => w.slug) } } },
    select: { role: true, user: { select: { email: true } }, workspace: { select: { slug: true } } },
    orderBy: [{ workspace: { slug: "asc" } }, { role: "asc" }],
  });
  console.log("Seeded demo data. Log in with any of these accounts (password = SEED_USER_PASSWORD):");
  for (const m of summary) console.log(`  ${m.workspace.slug.padEnd(12)} ${m.role.padEnd(7)} ${m.user.email}`);
  console.log(`Issues created: ${await prisma.issue.count({ where: { workspace: { slug: { in: WORKSPACES.map((w) => w.slug) } } } })}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
