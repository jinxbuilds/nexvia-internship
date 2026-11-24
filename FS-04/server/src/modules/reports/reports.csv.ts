type Cell = string | number | boolean | null | undefined;

/**
 * One CSV field. Values are quoted when needed, and text that a spreadsheet would run as
 * a formula (starting with = + - @ or a control character) is prefixed with an apostrophe.
 */
export function csvField(value: Cell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: Cell[][]): string {
  return rows.map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

interface ReportForCsv {
  sprintName: string;
  startedAt: Date | null;
  completedAt: Date;
  durationDays: number | null;
  committedPoints: number | null;
  committedIssues: number | null;
  completedPoints: number;
  completedIssues: number;
  carriedOverPoints: number;
  carriedOverIssues: number;
  addedIssues: number | null;
  addedPoints: number | null;
  issues: unknown;
}

interface ReportIssue {
  key: string;
  title: string;
  storyPoints: number | null;
  outcome: string;
  addedAfterStart: boolean | null;
}

/** The sprint figures, then a blank line, then one row per issue. */
export function sprintReportCsv(report: ReportForCsv): string {
  const yesNo = (v: boolean | null) => (v === null ? "" : v ? "yes" : "no");
  return toCsv([
    ["Metric", "Value"],
    ["Sprint", report.sprintName],
    ["Started", report.startedAt?.toISOString()],
    ["Completed", report.completedAt.toISOString()],
    ["Duration (days)", report.durationDays],
    ["Committed points", report.committedPoints],
    ["Committed issues", report.committedIssues],
    ["Completed points", report.completedPoints],
    ["Completed issues", report.completedIssues],
    ["Carried-over points", report.carriedOverPoints],
    ["Carried-over issues", report.carriedOverIssues],
    ["Issues added after start", report.addedIssues],
    ["Points added after start", report.addedPoints],
    [],
    ["Key", "Title", "Story points", "Outcome", "Added after start"],
    ...(report.issues as ReportIssue[]).map((i) => [
      i.key,
      i.title,
      i.storyPoints,
      i.outcome === "COMPLETED" ? "Completed" : "Carried over",
      yesNo(i.addedAfterStart),
    ]),
  ]);
}
