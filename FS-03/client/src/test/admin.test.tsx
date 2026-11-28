import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminCourseRow, AdminPayoutRow } from "../api/types";
import { server } from "./server";
import { makeUser, renderApp, signedInAs } from "./utils";

afterEach(() => vi.restoreAllMocks());

const payout = (overrides: Partial<AdminPayoutRow> = {}): AdminPayoutRow => ({
  id: "po-1",
  amountCents: 39920,
  status: "PENDING",
  reference: null,
  note: null,
  paidAt: null,
  soldAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-20T10:00:00.000Z",
  course: { id: "c-1", title: "Intro to TypeScript" },
  student: "Sam",
  instructor: { id: "i-1", name: "Ivy Instructor", email: "ivy@example.test" },
  updatedBy: null,
  ...overrides,
});

describe("admin payouts", () => {
  it("shows totals and marks a payout paid with a reference", async () => {
    signedInAs(makeUser("ADMIN"));
    let row = payout();
    server.use(
      http.get("/api/admin/payouts", () =>
        HttpResponse.json({
          totals: { earnedCents: 39920, pendingCents: row.status === "PAID" ? 0 : 39920, heldCents: 0, paidCents: row.status === "PAID" ? 39920 : 0 },
          instructors: [],
          data: [row],
        }),
      ),
      http.post("/api/admin/payouts/po-1/pay", async ({ request }) => {
        const body = (await request.json()) as { reference: string };
        row = payout({ status: "PAID", reference: body.reference, paidAt: "2026-11-28T10:00:00.000Z" });
        return HttpResponse.json(row);
      }),
    );
    renderApp("/admin/payouts");

    expect(await screen.findByRole("heading", { name: "Payouts" })).toBeInTheDocument();
    expect(screen.getByText(/No money moves/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Mark paid" }));
    await user.type(screen.getByLabelText("Payment reference"), "UTR-77");
    await user.click(screen.getByRole("button", { name: "Confirm paid" }));

    const table = await screen.findByRole("row", { name: /Intro to TypeScript/ });
    await waitFor(() => expect(within(table).getByText("Paid")).toBeInTheDocument());
    expect(within(table).getByText("Ref UTR-77")).toBeInTheDocument();
  });
});

const course = (overrides: Partial<AdminCourseRow> = {}): AdminCourseRow => ({
  id: "c-1",
  slug: "intro",
  title: "Intro to TypeScript",
  description: "d",
  category: "Programming",
  priceCents: 49900,
  currency: "inr",
  status: "PUBLISHED",
  archivedAt: null,
  updatedAt: "2026-11-20T10:00:00.000Z",
  instructor: { id: "i-1", name: "Ivy Instructor", email: "ivy@example.test" },
  enrollmentCount: 2,
  paymentCount: 1,
  deletable: false,
  ...overrides,
});

describe("admin courses", () => {
  it("offers Archive for a course with enrollments and confirms first", async () => {
    signedInAs(makeUser("ADMIN"));
    const deleted = vi.fn();
    server.use(
      http.get("/api/admin/manage/courses", () => HttpResponse.json({ data: [course()] })),
      http.delete("/api/admin/manage/courses/c-1", () => {
        deleted();
        return HttpResponse.json({ result: "archived" });
      }),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderApp("/admin/courses");

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Archive" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Archive it instead?"));
    expect(await screen.findByText(/Course archived/)).toBeInTheDocument();
    expect(deleted).toHaveBeenCalledOnce();
  });

  it("saves an edited price in paise", async () => {
    signedInAs(makeUser("ADMIN"));
    let body: unknown;
    server.use(
      http.get("/api/admin/manage/courses", () => HttpResponse.json({ data: [course()] })),
      http.patch("/api/admin/manage/courses/c-1", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({});
      }),
    );
    renderApp("/admin/courses");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const price = screen.getByLabelText(/Price/);
    await user.clear(price);
    await user.type(price, "999");
    expect(screen.getByText(/future purchases only/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(body).toMatchObject({ priceCents: 99900, title: "Intro to TypeScript" }));
  });
});
