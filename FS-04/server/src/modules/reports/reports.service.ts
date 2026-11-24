import type { Prisma } from "../../generated/prisma/client.js";
import { notFound } from "../../lib/errors.js";
import type { TenantContext } from "../../types/express.js";
import { sprintReportCsv } from "./reports.csv.js";

const WEEKLY_HISTORY = 12;

const summarySelect = {
  id: true,
  sprintId: true,
  projectId: true,
  sprintName: true,
  startedAt: true,
  completedAt: true,
  durationDays: true,
  committedPoints: true,
  committedIssues: true,
  completedPoints: true,
  completedIssues: true,
  carriedOverPoints: true,
  carriedOverIssues: true,
  addedIssues: true,
  addedPoints: true,
  carriedOverTo: true,
  createdAt: true,
} as const satisfies Prisma.SprintReportSelect;

export async function listSprintReports(ctx: TenantContext, projectId?: string) {
  const data = await ctx.db.sprintReport.findMany({
    where: { projectId },
    select: summarySelect,
    orderBy: { completedAt: "desc" },
  });
  return { data };
}

export async function getSprintReport(ctx: TenantContext, sprintId: string) {
  const report = await ctx.db.sprintReport.findFirst({
    where: { sprintId },
    select: { ...summarySelect, issues: true },
  });
  // Also the answer while the report job is still running after "Complete sprint".
  if (!report) throw notFound("Sprint report");
  return report;
}

export async function sprintReportFile(ctx: TenantContext, sprintId: string) {
  const report = await getSprintReport(ctx, sprintId);
  const name = report.sprintName.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "sprint";
  return { fileName: `sprint-report-${name}.csv`, csv: sprintReportCsv(report) };
}

export async function listWeeklySummaries(ctx: TenantContext) {
  const data = await ctx.db.workspaceSummary.findMany({
    select: {
      id: true,
      periodStart: true,
      periodEnd: true,
      issuesCreated: true,
      issuesCompleted: true,
      commentsAdded: true,
      sprintsCompleted: true,
      activeMembers: true,
    },
    orderBy: { periodStart: "desc" },
    take: WEEKLY_HISTORY,
  });
  return { data };
}
