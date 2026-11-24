import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SprintReport, WeeklySummary } from "../api/types";
import { startDownload } from "../lib/download";
import { server } from "./server";
import { apiError, me, PROJECT, renderApp, SLUG, workspace } from "./utils";

vi.mock("../lib/download", () => ({ startDownload: vi.fn() }));

const API = `/api/w/${SLUG}`;

function report(extra: Partial<SprintReport> = {}): SprintReport {
  return {
    id: "r-1",
    sprintId: "sp-7",
    projectId: PROJECT.id,
    sprintName: "Sprint 7",
    startedAt: "2026-11-10T09:00:00.000Z",
    completedAt: "2026-11-13T09:00:00.000Z",
    durationDays: 3,
    committedPoints: 10,
    committedIssues: 3,
    completedPoints: 11,
    completedIssues: 2,
    carriedOverPoints: 5,
    carriedOverIssues: 1,
    addedIssues: 1,
    addedPoints: 8,
    carriedOverTo: "sp-8",
    createdAt: "2026-11-13T09:00:01.000Z",
    issues: [
      { id: "i-1", key: "WEB-1", title: "Login form", storyPoints: 3, outcome: "COMPLETED", addedAfterStart: false },
      { id: "i-2", key: "WEB-2", title: "Password reset", storyPoints: 5, outcome: "CARRIED_OVER", addedAfterStart: false },
      { id: "i-5", key: "WEB-5", title: "Hotfix", storyPoints: 8, outcome: "COMPLETED", addedAfterStart: true },
    ],
    ...extra,
  };
}

const WEEK: WeeklySummary = {
  id: "ws-sum-1",
  periodStart: "2026-11-16T00:00:00.000Z",
  periodEnd: "2026-11-23T00:00:00.000Z",
  issuesCreated: 12,
  issuesCompleted: 7,
  commentsAdded: 31,
  sprintsCompleted: 1,
  activeMembers: 4,
};

function setup({ reports = [report()], weekly = [WEEK] }: { reports?: SprintReport[]; weekly?: WeeklySummary[] } = {}) {
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: me() })),
    http.get(API, () => HttpResponse.json(workspace("VIEWER"))),
    http.get(`${API}/projects`, () => HttpResponse.json({ data: [PROJECT] })),
    http.get(`${API}/reports/sprints`, () =>
      HttpResponse.json({ data: reports.map(({ issues: _issues, ...summary }) => summary) }),
    ),
    http.get(`${API}/reports/sprints/:sprintId`, ({ params }) => {
      const found = reports.find((r) => r.sprintId === params.sprintId);
      return found
        ? HttpResponse.json(found)
        : HttpResponse.json(apiError("NOT_FOUND", "Sprint report not found"), { status: 404 });
    }),
    http.get(`${API}/reports/weekly`, () => HttpResponse.json({ data: weekly })),
  );
}

beforeEach(() => vi.mocked(startDownload).mockReset());

describe("reports page", () => {
  it("lists sprint reports and shows the selected one's figures and issues", async () => {
    setup();
    const user = userEvent.setup();
    const view = renderApp(`/w/${SLUG}/reports`);
    const table = await screen.findByRole("table", { name: "Sprint reports" });
    const row = within(table).getByRole("button", { name: "Sprint 7" }).closest("tr")!;
    expect(within(row).getByText("WEB")).toBeInTheDocument();
    expect(within(row).getByText("10 → 11")).toBeInTheDocument();
    expect(within(row).getByText("1 issue (5 pts)")).toBeInTheDocument();

    await user.click(within(table).getByRole("button", { name: "Sprint 7" }));
    expect(view.router.state.location.search).toBe("?sprint=sp-7");
    const detail = await screen.findByRole("region", { name: "Report for Sprint 7" });
    const figure = (label: string) => within(detail).getByText(label, { selector: "dt" }).closest("div")!;
    expect(within(figure("Committed points")).getByText("10")).toBeInTheDocument();
    expect(within(figure("Completed points")).getByText("11")).toBeInTheDocument();
    expect(within(figure("Carried-over points")).getByText("5")).toBeInTheDocument();
    expect(within(figure("Added after start")).getByText("8")).toBeInTheDocument();
    expect(within(detail).getByText(/3 days/)).toBeInTheDocument();

    const issues = within(detail).getByRole("table", { name: "Sprint issues" });
    const hotfix = within(issues).getByText("WEB-5").closest("tr")!;
    expect(within(hotfix).getByText("Added after start")).toBeInTheDocument();
    expect(within(hotfix).getByText("Completed")).toBeInTheDocument();
    expect(within(within(issues).getByText("WEB-2").closest("tr")!).getByText("Carried over")).toBeInTheDocument();
  });

  it("downloads the CSV from the API", async () => {
    setup();
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/reports?sprint=sp-7`);
    const detail = await screen.findByRole("region", { name: "Report for Sprint 7" });
    await user.click(within(detail).getByRole("button", { name: "Download CSV" }));
    expect(startDownload).toHaveBeenCalledWith(`${window.location.origin}/api/w/${SLUG}/reports/sprints/sp-7/csv`);
  });

  it("shows unknown committed figures as dashes for older sprints", async () => {
    setup({ reports: [report({ committedPoints: null, committedIssues: null, addedIssues: null, addedPoints: null })] });
    renderApp(`/w/${SLUG}/reports?sprint=sp-7`);
    const detail = await screen.findByRole("region", { name: "Report for Sprint 7" });
    expect(within(detail).getByText(/started before committed scope was recorded/)).toBeInTheDocument();
    const committed = within(detail).getByText("Committed points").closest("div")!;
    expect(within(committed).getByText("—")).toBeInTheDocument();
  });

  it("explains a report that is still being prepared", async () => {
    setup();
    renderApp(`/w/${SLUG}/reports?sprint=sp-9`);
    expect(await screen.findByText(/This sprint has no report yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("shows weekly summaries with their UTC week", async () => {
    setup();
    renderApp(`/w/${SLUG}/reports`);
    const table = await screen.findByRole("table", { name: "Weekly summaries" });
    const row = within(table).getAllByRole("row")[1]!;
    const cells = within(row).getAllByRole("cell").map((c) => c.textContent);
    const day = (iso: string) =>
      new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    expect(cells).toEqual([`${day("2026-11-16")} – ${day("2026-11-22")}`, "12", "7", "31", "1", "4"]);
  });

  it("has helpful empty states", async () => {
    setup({ reports: [], weekly: [] });
    renderApp(`/w/${SLUG}/reports`);
    expect(await screen.findByText("No sprint reports yet")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("No weekly summaries yet")).toBeInTheDocument());
  });
});
