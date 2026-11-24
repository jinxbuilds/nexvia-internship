import { useQuery } from "@tanstack/react-query";
import { Navigate, useSearchParams } from "react-router";
import { ApiError } from "../api/client";
import { keys, projectApi, reportApi } from "../api/endpoints";
import type { SprintReport } from "../api/types";
import { Badge, Button, EmptyState, ErrorState, formatDate, PageHeader, Spinner } from "../components/ui";
import { startDownload } from "../lib/download";
import { useWorkspace } from "../workspace/WorkspaceContext";

/** "—" where a figure is unknown (sprints started before the committed scope was recorded). */
const num = (value: number | null | undefined) => (value === null || value === undefined ? "—" : String(value));

/** Weekly periods are UTC days, so they are shown in UTC whatever the viewer's time zone. */
const utcDay = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-md bg-slate-50 px-3 py-2">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-slate-500">{note}</dd>}
    </div>
  );
}

function ReportDetail({ report }: { report: SprintReport }) {
  const { slug } = useWorkspace();
  return (
    <section aria-label={`Report for ${report.sprintName}`} className="rounded-lg bg-white p-4 ring-1 ring-slate-200">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{report.sprintName}</h2>
          <p className="text-xs text-slate-500">
            {formatDate(report.startedAt)} – {formatDate(report.completedAt)}
            {report.durationDays !== null && ` · ${report.durationDays} days`}
          </p>
        </div>
        <Button variant="secondary" onClick={() => startDownload(reportApi.sprintCsvUrl(slug, report.sprintId))}>
          Download CSV
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Figure label="Committed points" value={num(report.committedPoints)} note={`${num(report.committedIssues)} issues`} />
        <Figure label="Completed points" value={num(report.completedPoints)} note={`${report.completedIssues} issues`} />
        <Figure label="Carried-over points" value={num(report.carriedOverPoints)} note={`${report.carriedOverIssues} issues`} />
        <Figure label="Added after start" value={num(report.addedPoints)} note={`${num(report.addedIssues)} issues`} />
      </dl>
      {report.committedPoints === null && (
        <p className="mt-2 text-xs text-slate-500">This sprint started before committed scope was recorded, so those figures are unknown.</p>
      )}

      {report.issues.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">The sprint had no issues when it was completed.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="Sprint issues">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Key</th>
                <th className="px-3 py-2 font-medium">Title</th>
                <th className="px-3 py-2 font-medium">Points</th>
                <th className="px-3 py-2 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.issues.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2 font-medium text-indigo-600">{i.key}</td>
                  <td className="px-3 py-2">
                    {i.title}
                    {i.addedAfterStart && <Badge className="ml-2 bg-sky-100 text-sky-800">Added after start</Badge>}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{num(i.storyPoints)}</td>
                  <td className="px-3 py-2">
                    {i.outcome === "COMPLETED" ? (
                      <Badge className="bg-emerald-100 text-emerald-800">Completed</Badge>
                    ) : (
                      <Badge className="bg-amber-100 text-amber-800">Carried over</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SelectedReport({ sprintId }: { sprintId: string }) {
  const { slug } = useWorkspace();
  const report = useQuery({ queryKey: keys.sprintReport(slug, sprintId), queryFn: () => reportApi.sprint(slug, sprintId) });
  if (report.isPending) return <Spinner label="Loading report…" />;
  if (report.error instanceof ApiError && report.error.status === 404) {
    // The report is built by a background job a moment after the sprint is completed.
    return (
      <div className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-800" role="status">
        <p>This sprint has no report yet. Reports are prepared in the background right after a sprint is completed.</p>
        <Button variant="secondary" className="mt-3" onClick={() => void report.refetch()}>
          Check again
        </Button>
      </div>
    );
  }
  if (report.error) return <ErrorState error={report.error} onRetry={() => void report.refetch()} />;
  return <ReportDetail report={report.data} />;
}

export function ReportsPage() {
  const { slug, can } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const allowed = can("report:read");
  const selected = params.get("sprint");

  const reports = useQuery({ queryKey: keys.sprintReports(slug), queryFn: () => reportApi.sprints(slug), enabled: allowed });
  const weekly = useQuery({ queryKey: keys.weekly(slug), queryFn: () => reportApi.weekly(slug), enabled: allowed });
  const projects = useQuery({ queryKey: keys.projects(slug), queryFn: () => projectApi.list(slug), enabled: allowed });
  const projectKey = new Map(projects.data?.data.map((p) => [p.id, p.key]));

  if (!allowed) return <Navigate to={`/w/${slug}`} replace />;

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader title="Reports" />

      <section aria-labelledby="sprint-reports-heading" className="space-y-3">
        <h2 id="sprint-reports-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Sprint reports
        </h2>
        {reports.isPending && <Spinner />}
        {reports.error && <ErrorState error={reports.error} onRetry={() => void reports.refetch()} />}
        {reports.data && reports.data.data.length === 0 && !selected && (
          <EmptyState title="No sprint reports yet">A report is created each time a sprint is completed.</EmptyState>
        )}
        {reports.data && reports.data.data.length > 0 && (
          <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
            <table className="w-full text-left text-sm" aria-label="Sprint reports">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Sprint</th>
                  <th className="px-3 py-2 font-medium">Project</th>
                  <th className="px-3 py-2 font-medium">Completed</th>
                  <th className="px-3 py-2 font-medium">Committed → done (points)</th>
                  <th className="px-3 py-2 font-medium">Carried over</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reports.data.data.map((r) => (
                  <tr key={r.id} className={r.sprintId === selected ? "bg-indigo-50" : undefined}>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        className="font-medium text-indigo-600 hover:underline"
                        aria-current={r.sprintId === selected ? "true" : undefined}
                        onClick={() => setParams({ sprint: r.sprintId })}
                      >
                        {r.sprintName}
                      </button>
                    </td>
                    <td className="px-3 py-2">{projectKey.get(r.projectId) ?? "—"}</td>
                    <td className="px-3 py-2">{formatDate(r.completedAt)}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {num(r.committedPoints)} → {r.completedPoints}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {r.carriedOverIssues} {r.carriedOverIssues === 1 ? "issue" : "issues"} ({r.carriedOverPoints} pts)
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {selected && <SelectedReport sprintId={selected} />}
      </section>

      <section aria-labelledby="weekly-heading" className="space-y-3">
        <h2 id="weekly-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Weekly summaries
        </h2>
        <p className="text-xs text-slate-500">Prepared every Monday at 00:00 UTC for the week (Monday to Sunday, UTC) that just ended.</p>
        {weekly.isPending && <Spinner />}
        {weekly.error && <ErrorState error={weekly.error} onRetry={() => void weekly.refetch()} />}
        {weekly.data && weekly.data.data.length === 0 && (
          <EmptyState title="No weekly summaries yet">The first one appears after the next Monday.</EmptyState>
        )}
        {weekly.data && weekly.data.data.length > 0 && (
          <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
            <table className="w-full text-left text-sm" aria-label="Weekly summaries">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Week</th>
                  <th className="px-3 py-2 font-medium">Issues created</th>
                  <th className="px-3 py-2 font-medium">Issues completed</th>
                  <th className="px-3 py-2 font-medium">Comments</th>
                  <th className="px-3 py-2 font-medium">Sprints completed</th>
                  <th className="px-3 py-2 font-medium">Active members</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {weekly.data.data.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {utcDay(Date.parse(s.periodStart))} – {utcDay(Date.parse(s.periodEnd) - 1)}
                    </td>
                    <td className="px-3 py-2">{s.issuesCreated}</td>
                    <td className="px-3 py-2">{s.issuesCompleted}</td>
                    <td className="px-3 py-2">{s.commentsAdded}</td>
                    <td className="px-3 py-2">{s.sprintsCompleted}</td>
                    <td className="px-3 py-2">{s.activeMembers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
