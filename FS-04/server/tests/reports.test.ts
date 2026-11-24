import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { csvField } from "../src/modules/reports/reports.csv.js";
import { buildWeeklySummaries, previousWeek, processReports } from "../src/queue/processors/reports.js";
import { getQueue } from "../src/queue/queues.js";
import { addMember, createIssue, createSprint, registerUser, setupWorkspace, type TestUser } from "./helpers.js";
import { waitForQueuesIdle } from "./queue-helpers.js";

const DAY_MS = 24 * 60 * 60 * 1000;

type Project = Awaited<ReturnType<typeof setupWorkspace>>["project"];

async function finish(user: TestUser, base: string, project: Project, issueId: string) {
  await user.agent.post(`${base}/issues/${issueId}/move`).send({ statusId: project.inProgress }).expect(200);
  await user.agent.post(`${base}/issues/${issueId}/move`).send({ statusId: project.done }).expect(200);
}

/**
 * Committed at start: A (3), B (5), C (2) = 10 points, 3 issues.
 * After start: E (8) is added, C goes back to the backlog, A and E are finished.
 * At completion: completed A + E = 11 points; B (5) carries over; E was added (8).
 */
async function completedSprint() {
  const ctx = await setupWorkspace("Reports", "REP");
  const { owner, workspace, project, base } = ctx;
  const sprint = await createSprint(owner, workspace.slug, project.id, "Sprint 7");
  const next = await createSprint(owner, workspace.slug, project.id, "Sprint 8");
  const a = await createIssue(owner, workspace.slug, project.id, { title: "A", storyPoints: 3, sprintId: sprint.id });
  const b = await createIssue(owner, workspace.slug, project.id, { title: "B, \"quoted\"", storyPoints: 5, sprintId: sprint.id });
  const c = await createIssue(owner, workspace.slug, project.id, { title: "C", storyPoints: 2, sprintId: sprint.id });
  await owner.agent.post(`${base}/sprints/${sprint.id}/start`).send({}).expect(200);

  const e = await createIssue(owner, workspace.slug, project.id, { title: "=E", storyPoints: 8, sprintId: sprint.id });
  await owner.agent.post(`${base}/issues/${c.id}/sprint`).send({ sprintId: null }).expect(200);
  await finish(owner, base, project, a.id);
  await finish(owner, base, project, e.id);
  // As if the sprint had started three days ago.
  await prisma.sprint.update({ where: { id: sprint.id }, data: { startedAt: new Date(Date.now() - 3 * DAY_MS) } });

  await owner.agent.post(`${base}/sprints/${sprint.id}/complete`).send({ moveOpenIssuesTo: next.id }).expect(200);
  await waitForQueuesIdle();
  return { ...ctx, sprint, next, issues: { a, b, c, e } };
}

describe("sprint report", () => {
  it("compares committed and completed work, carry-over, added scope and duration", async () => {
    const { owner, base, sprint, next, project, issues } = await completedSprint();
    const res = await owner.agent.get(`${base}/reports/sprints/${sprint.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      sprintId: sprint.id,
      projectId: project.id,
      sprintName: "Sprint 7",
      committedPoints: 10,
      committedIssues: 3,
      completedPoints: 11,
      completedIssues: 2,
      carriedOverPoints: 5,
      carriedOverIssues: 1,
      addedIssues: 1,
      addedPoints: 8,
      carriedOverTo: next.id,
      durationDays: 3,
    });
    expect(res.body.issues).toEqual([
      { id: issues.a.id, key: issues.a.key, title: "A", storyPoints: 3, outcome: "COMPLETED", addedAfterStart: false },
      { id: issues.b.id, key: issues.b.key, title: 'B, "quoted"', storyPoints: 5, outcome: "CARRIED_OVER", addedAfterStart: false },
      { id: issues.e.id, key: issues.e.key, title: "=E", storyPoints: 8, outcome: "COMPLETED", addedAfterStart: true },
    ]);

    const list = await owner.agent.get(`${base}/reports/sprints`).query({ projectId: project.id });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).not.toHaveProperty("issues");
  });

  it("downloads the report as CSV", async () => {
    const { owner, base, sprint, issues } = await completedSprint();
    const res = await owner.agent.get(`${base}/reports/sprints/${sprint.id}/csv`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="?sprint-report-Sprint-7\.csv"?$/);
    const lines = res.text.split("\r\n");
    expect(lines).toEqual(
      expect.arrayContaining([
        "Metric,Value",
        "Sprint,Sprint 7",
        "Committed points,10",
        "Completed points,11",
        "Carried-over issues,1",
        "Points added after start,8",
        "Key,Title,Story points,Outcome,Added after start",
        `${issues.a.key},A,3,Completed,no`,
        `${issues.b.key},"B, ""quoted""",5,Carried over,no`,
        `${issues.e.key},'=E,8,Completed,yes`,
      ]),
    );
  });

  it("is built once, however often the job runs", async () => {
    const { owner, base, sprint, workspace } = await completedSprint();
    const event = await prisma.domainEvent.findFirstOrThrow({ where: { workspaceId: workspace.id, type: "sprint.completed" } });
    await processReports({ name: "sprint-report", data: { eventId: event.id } } as never);
    expect(await prisma.sprintReport.count({ where: { sprintId: sprint.id } })).toBe(1);
    expect((await owner.agent.get(`${base}/reports/sprints/${sprint.id}`)).body.completedPoints).toBe(11);
  });

  it("is readable by every member, and missing reports are 404", async () => {
    const { owner, workspace, base, sprint, next } = await completedSprint();
    const viewer = await registerUser("Viewer");
    await addMember(owner, workspace.slug, viewer, "VIEWER");
    expect((await viewer.agent.get(`${base}/reports/sprints/${sprint.id}`)).status).toBe(200);
    expect((await viewer.agent.get(`${base}/reports/sprints/${sprint.id}/csv`)).status).toBe(200);
    expect((await owner.agent.get(`${base}/reports/sprints/${next.id}`)).status).toBe(404);
  });
});

describe("weekly workspace summary", () => {
  it("covers the last full week, Monday to Monday (UTC)", () => {
    const tuesday = previousWeek(new Date("2026-11-24T15:30:00Z"));
    expect(tuesday.start.toISOString()).toBe("2026-11-16T00:00:00.000Z");
    expect(tuesday.end.toISOString()).toBe("2026-11-23T00:00:00.000Z");
    const mondayMidnight = previousWeek(new Date("2026-11-23T00:00:00Z"));
    expect(mondayMidnight.start.toISOString()).toBe("2026-11-16T00:00:00.000Z");
  });

  it("counts each workspace's activity in that week and stores one row per week", async () => {
    const { owner, workspace, project, base } = await setupWorkspace("Weekly", "WK");
    const quiet = await setupWorkspace("Quiet", "QT");
    const dana = await registerUser("Dana");
    await addMember(owner, workspace.slug, dana, "MEMBER");

    const one = await createIssue(owner, workspace.slug, project.id);
    await createIssue(dana, workspace.slug, project.id);
    await finish(owner, base, project, one.id);
    await dana.agent.post(`${base}/issues/${one.id}/comments`).send({ body: "Done!" }).expect(201);
    await waitForQueuesIdle();

    const now = new Date("2026-11-24T00:00:00Z");
    const inWeek = new Date("2026-11-18T12:00:00Z");
    await prisma.domainEvent.updateMany({ where: { workspaceId: { in: [workspace.id, quiet.workspace.id] } }, data: { createdAt: inWeek } });
    // An event outside the week is ignored.
    const late = await createIssue(owner, workspace.slug, project.id);
    expect(late.id).toBeDefined();

    await buildWeeklySummaries(now);
    await buildWeeklySummaries(now);

    const res = await owner.agent.get(`${base}/reports/weekly`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      periodStart: "2026-11-16T00:00:00.000Z",
      periodEnd: "2026-11-23T00:00:00.000Z",
      issuesCreated: 2,
      issuesCompleted: 1,
      commentsAdded: 1,
      sprintsCompleted: 0,
      activeMembers: 2,
    });
    // The other workspace's own project creation produced no counted events: zeros, not a gap.
    const other = await quiet.owner.agent.get(`${quiet.base}/reports/weekly`);
    expect(other.body.data[0]).toMatchObject({ issuesCreated: 0, issuesCompleted: 0, activeMembers: 0 });
  });

  it("runs through the reports queue", async () => {
    await setupWorkspace("Queued", "QD");
    const job = await getQueue("reports").add("weekly-summary", { now: "2026-11-24T00:00:00Z" });
    await waitForQueuesIdle();
    const done = await getQueue("reports").getJob(job.id!);
    expect(await done?.getState()).toBe("completed");
    expect(done?.returnvalue).toEqual({ workspaces: 1, periodStart: "2026-11-16T00:00:00.000Z" });
  });
});

describe("CSV fields", () => {
  it("quotes separators and neutralises spreadsheet formulas", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField('a,"b"')).toBe('"a,""b"""');
    expect(csvField("line\nbreak")).toBe('"line\nbreak"');
    expect(csvField("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvField("+1")).toBe("'+1");
    expect(csvField(-3)).toBe("-3");
    expect(csvField(null)).toBe("");
  });
});
