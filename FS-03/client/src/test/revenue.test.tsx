import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { RevenueReport } from "../api/types";
import { server } from "./server";
import { makeUser, renderApp, signedInAs } from "./utils";

// Chart.js needs a real canvas; the stub exposes what each chart was given.
vi.mock("react-chartjs-2", () => ({
  Bar: ({ data }: { data: { labels: string[]; datasets: { label: string; data: number[] }[] } }) => (
    <div
      data-testid={`chart-${data.datasets[0]!.label}`}
      data-labels={JSON.stringify(data.labels)}
      data-values={JSON.stringify(data.datasets[0]!.data)}
    />
  ),
}));

/** The figure under a summary tile's label (labels such as "Your revenue" also head table columns). */
const tile = (label: string) => screen.getAllByText(label).find((el) => el.tagName === "P")!.nextElementSibling;

const months = Array.from({ length: 12 }, (_, i) => ({
  month: `2026-${String(i + 1).padStart(2, "0")}`,
  sales: i === 10 ? 2 : 0,
  grossCents: i === 10 ? 99800 : 0,
  platformFeeCents: i === 10 ? 19960 : 0,
  instructorShareCents: i === 10 ? 79840 : 0,
}));

function report(overrides: Partial<RevenueReport> = {}): RevenueReport {
  return {
    currency: "inr",
    scope: "instructor",
    totals: { sales: 2, grossCents: 99800, platformFeeCents: 19960, instructorShareCents: 79840, enrollments: 4, completed: 1, completionRate: 25 },
    payouts: { earnedCents: 79840, pendingCents: 39920, heldCents: 20000, paidCents: 19920 },
    byMonth: months,
    byCourse: [
      { courseId: "c-1", title: "Intro to TypeScript", sales: 2, grossCents: 99800, platformFeeCents: 19960, instructorShareCents: 79840, enrollments: 3, completed: 1, completionRate: 33.3 },
      { courseId: "c-2", title: "SQL for Analysts", sales: 0, grossCents: 0, platformFeeCents: 0, instructorShareCents: 0, enrollments: 1, completed: 0, completionRate: 0 },
    ],
    ...overrides,
  };
}

describe("instructor revenue dashboard", () => {
  it("shows the figures from the API and feeds them to the charts", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    server.use(
      http.get("/api/instructor/revenue", () => HttpResponse.json(report())),
      http.get("/api/instructor/payouts", () => HttpResponse.json({ totals: report().payouts, data: [] })),
    );
    renderApp("/teach/revenue");

    expect(await screen.findByRole("heading", { name: "Revenue" })).toBeInTheDocument();
    expect(tile("Earned")).toHaveTextContent("₹798.40");
    expect(tile("Pending")).toHaveTextContent("₹399.20");
    expect(tile("On hold")).toHaveTextContent("₹200.00");
    expect(tile("Paid out")).toHaveTextContent("₹199.20");
    expect(tile("Gross sales")).toHaveTextContent("₹998.00");
    expect(tile("Platform fee (20 %)")).toHaveTextContent("₹199.60");
    expect(tile("Enrollments")).toHaveTextContent("4");
    expect(screen.getByText("1 completed · 25% completion")).toBeInTheDocument();

    const monthly = screen.getByTestId("chart-Revenue");
    expect(JSON.parse(monthly.dataset.values!)[10]).toBe(798.4);
    expect(JSON.parse(monthly.dataset.labels!)).toHaveLength(12);
    const perCourse = screen.getByTestId("chart-Sales");
    expect(JSON.parse(perCourse.dataset.labels!)).toEqual(["Intro to TypeScript", "SQL for Analysts"]);
    expect(JSON.parse(perCourse.dataset.values!)).toEqual([2, 0]);

    const row = screen.getByRole("row", { name: /Intro to TypeScript/ });
    expect(within(row).getByText(/33\.3%/)).toBeInTheDocument();
    expect(within(row).getAllByText("₹798.40").length).toBeGreaterThan(0);
  });

  it("says so when there are no published courses", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    server.use(
      http.get("/api/instructor/revenue", () => HttpResponse.json(report({ byCourse: [] }))),
      http.get("/api/instructor/payouts", () => HttpResponse.json({ totals: report().payouts, data: [] })),
    );
    renderApp("/teach/revenue");
    expect(await screen.findByText("No published courses yet")).toBeInTheDocument();
  });

  it("keeps students out", async () => {
    signedInAs(makeUser("STUDENT"));
    renderApp("/teach/revenue");
    expect(screen.queryByRole("heading", { name: "Revenue" })).not.toBeInTheDocument();
  });
});

describe("admin platform revenue", () => {
  it("shows platform totals, including what the platform kept", async () => {
    signedInAs(makeUser("ADMIN"));
    server.use(http.get("/api/admin/revenue", () => HttpResponse.json(report({ scope: "platform" }))));
    renderApp("/admin/revenue");

    expect(await screen.findByRole("heading", { name: "Platform revenue" })).toBeInTheDocument();
    expect(tile("Instructor share (earned)")).toHaveTextContent("₹798.40");
    expect(tile("Payouts owed")).toHaveTextContent("₹399.20");
    expect(tile("Payouts on hold")).toHaveTextContent("₹200.00");
    expect(tile("Paid out")).toHaveTextContent("₹199.20");
    expect(screen.queryByText("Paid to instructors")).not.toBeInTheDocument();
    expect(tile("Platform fee (20 %)")).toHaveTextContent("₹199.60");
    expect(screen.getByTestId("chart-Gross sales")).toBeInTheDocument();
  });
});
