import { UnrecoverableError, type Job } from "bullmq";
import type { Prisma } from "../../generated/prisma/client.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import type { EventJobData } from "../dispatch.js";

const DAY_MS = 24 * 60 * 60 * 1000;

interface SnapshotIssue {
  id: string;
  key: string;
  title: string;
  storyPoints: number | null;
  done: boolean;
}

interface SprintCompletedPayload {
  sprint: { id: string; name: string; projectId: string; startedAt: string | null; completedAt: string };
  summary: { movedTo: string | null };
  issues?: SnapshotIssue[];
}

interface CommittedScope {
  committedPoints: number | null;
  committedIssueCount: number | null;
  committedIssueIds: string[];
}

const points = (issues: SnapshotIssue[]) => issues.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);

/**
 * The sprint report figures. "Committed" is the scope when the sprint started; the
 * outcome comes from the issues in the sprint when it completed: done ones count as
 * completed, the rest as carried over. Issues that joined after the start are "added".
 */
export function buildSprintReport(scope: CommittedScope, payload: SprintCompletedPayload & { issues: SnapshotIssue[] }) {
  const { sprint, issues } = payload;
  const completed = issues.filter((i) => i.done);
  const carried = issues.filter((i) => !i.done);
  const known = scope.committedIssueCount !== null;
  const committedIds = new Set(scope.committedIssueIds);
  const added = known ? issues.filter((i) => !committedIds.has(i.id)) : null;
  const startedAt = sprint.startedAt ? new Date(sprint.startedAt) : null;
  const completedAt = new Date(sprint.completedAt);

  return {
    sprintName: sprint.name,
    projectId: sprint.projectId,
    startedAt,
    completedAt,
    durationDays: startedAt ? Math.round(((completedAt.getTime() - startedAt.getTime()) / DAY_MS) * 10) / 10 : null,
    committedPoints: scope.committedPoints,
    committedIssues: scope.committedIssueCount,
    completedPoints: points(completed),
    completedIssues: completed.length,
    carriedOverPoints: points(carried),
    carriedOverIssues: carried.length,
    addedIssues: added?.length ?? null,
    addedPoints: added ? points(added) : null,
    carriedOverTo: payload.summary.movedTo,
    issues: issues.map((i) => ({
      id: i.id,
      key: i.key,
      title: i.title,
      storyPoints: i.storyPoints,
      outcome: i.done ? "COMPLETED" : "CARRIED_OVER",
      addedAfterStart: known ? !committedIds.has(i.id) : null,
    })),
  };
}

async function sprintReport(job: Job<EventJobData>) {
  const event = await prisma.domainEvent.findUnique({ where: { id: job.data.eventId } });
  if (!event) return { created: false };
  const payload = event.payload as unknown as SprintCompletedPayload;
  if (!payload.issues) {
    logger.warn({ eventId: event.id }, "sprint.completed event has no issue snapshot; no report built");
    return { created: false };
  }
  const scope = await prisma.sprint.findUnique({
    where: { id: payload.sprint.id },
    select: { committedPoints: true, committedIssueCount: true, committedIssueIds: true },
  });
  if (!scope) return { created: false };

  const report = buildSprintReport(scope, { ...payload, issues: payload.issues });
  const data = { ...report, issues: report.issues as Prisma.InputJsonValue };
  await prisma.sprintReport.upsert({
    where: { workspaceId_sprintId: { workspaceId: event.workspaceId, sprintId: payload.sprint.id } },
    create: { workspaceId: event.workspaceId, sprintId: payload.sprint.id, ...data },
    update: data,
  });
  return { created: true };
}

/** The last full week before `now`: Monday 00:00 UTC to the following Monday. */
export function previousWeek(now: Date) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  const end = new Date(today - daysSinceMonday * DAY_MS);
  return { start: new Date(end.getTime() - 7 * DAY_MS), end };
}

interface WeekCounts {
  workspaceId: string;
  created: bigint;
  completed: bigint;
  comments: bigint;
  sprints: bigint;
  active: bigint;
}

/** Counts each workspace's activity for the previous week from the outbox and stores it. */
export async function buildWeeklySummaries(now: Date) {
  const { start, end } = previousWeek(now);
  const rows = await prisma.$queryRaw<WeekCounts[]>`
    SELECT "workspaceId",
      count(*) FILTER (WHERE type = 'issue.created') AS created,
      count(*) FILTER (WHERE type = 'issue.moved' AND payload->'to'->>'category' = 'DONE') AS completed,
      count(*) FILTER (WHERE type = 'comment.created') AS comments,
      count(*) FILTER (WHERE type = 'sprint.completed') AS sprints,
      count(DISTINCT "actorId") AS active
    FROM "DomainEvent"
    WHERE "createdAt" >= ${start} AND "createdAt" < ${end}
    GROUP BY "workspaceId"`;
  const counts = new Map(rows.map((r) => [r.workspaceId, r]));

  // Every workspace gets a row, so a quiet week shows as zeros rather than a gap.
  const workspaces = await prisma.workspace.findMany({ select: { id: true } });
  for (const { id } of workspaces) {
    const c = counts.get(id);
    const data = {
      periodEnd: end,
      issuesCreated: Number(c?.created ?? 0),
      issuesCompleted: Number(c?.completed ?? 0),
      commentsAdded: Number(c?.comments ?? 0),
      sprintsCompleted: Number(c?.sprints ?? 0),
      activeMembers: Number(c?.active ?? 0),
    };
    await prisma.workspaceSummary.upsert({
      where: { workspaceId_periodStart: { workspaceId: id, periodStart: start } },
      create: { workspaceId: id, periodStart: start, ...data },
      update: data,
    });
  }
  return { workspaces: workspaces.length, periodStart: start.toISOString() };
}

export async function processReports(job: Job) {
  if (job.name === "sprint-report") return sprintReport(job as Job<EventJobData>);
  // Scheduled runs use the time they are processed; `now` lets a run be repeated for a past week.
  if (job.name === "weekly-summary") return buildWeeklySummaries(new Date((job.data as { now?: string }).now ?? Date.now()));
  throw new UnrecoverableError(`Unknown reports job ${job.name}`);
}
