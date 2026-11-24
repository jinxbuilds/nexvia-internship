import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { AppNotification, IssueDetail } from "../api/types";
import { server } from "./server";
import { boardView, card, me, PROJECT, renderApp, SLUG, STATUS, workspace } from "./utils";

const API = `/api/w/${SLUG}`;
const ME = me();
const GRACE = { id: "u-2", name: "Grace Hopper" };

function notification(id: string, extra: Partial<AppNotification>): AppNotification {
  return {
    id,
    type: "ISSUE_ASSIGNED",
    issueId: null,
    sprintId: null,
    data: { actor: GRACE },
    readAt: null,
    createdAt: "2026-11-24T09:00:00.000Z",
    ...extra,
  };
}

const ISSUE = { id: "i-1", key: "WEB-1", title: "Issue number 1", projectId: PROJECT.id };

function issueDetail(): IssueDetail {
  return {
    ...card(1, STATUS.todo.id, "a0"),
    projectId: PROJECT.id,
    number: 1,
    description: null,
    reporter: { id: ME.id, name: ME.name },
    status: { id: STATUS.todo.id, name: STATUS.todo.name, category: "TODO" },
    sprint: null,
    createdAt: "2026-11-20T10:00:00.000Z",
  };
}

/** Projects page with a bell holding two unread notifications and one read one. */
function setup() {
  const state = {
    items: [
      notification("n-1", { type: "MENTIONED", issueId: ISSUE.id, data: { actor: GRACE, issue: ISSUE, excerpt: "Can you check this?" } }),
      notification("n-2", { type: "SPRINT_COMPLETED", sprintId: "sp-1", data: { actor: GRACE, sprint: { id: "sp-1", name: "Sprint 7", projectId: PROJECT.id } } }),
      notification("n-3", { type: "COMMENT_ADDED", issueId: ISSUE.id, data: { actor: null, issue: ISSUE }, readAt: "2026-11-24T08:00:00.000Z" }),
    ],
  };
  const posts: string[] = [];
  const board = boardView();
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: ME })),
    http.get(API, () => HttpResponse.json(workspace("MEMBER"))),
    http.get(`${API}/projects`, () => HttpResponse.json({ data: [PROJECT] })),
    http.get(`${API}/notifications/unread-count`, () =>
      HttpResponse.json({ count: state.items.filter((n) => !n.readAt).length }),
    ),
    http.get(`${API}/notifications`, () => HttpResponse.json({ data: state.items, nextCursor: null })),
    http.post(`${API}/notifications/read-all`, () => {
      posts.push("read-all");
      const updated = state.items.filter((n) => !n.readAt).length;
      state.items = state.items.map((n) => ({ ...n, readAt: n.readAt ?? "2026-11-24T10:00:00.000Z" }));
      return HttpResponse.json({ updated });
    }),
    http.post(`${API}/notifications/:id/read`, ({ params }) => {
      posts.push(`read:${String(params.id)}`);
      state.items = state.items.map((n) => (n.id === params.id ? { ...n, readAt: "2026-11-24T10:00:00.000Z" } : n));
      return HttpResponse.json(state.items.find((n) => n.id === params.id));
    }),
    // The issue's board, for following a notification link.
    http.get(`${API}/projects/${PROJECT.id}`, () => HttpResponse.json(PROJECT)),
    http.get(`${API}/projects/${PROJECT.id}/boards`, () => HttpResponse.json({ data: [board] })),
    http.get(`${API}/boards/${board.id}`, () => HttpResponse.json(board)),
    http.get(`${API}/issues/${ISSUE.id}`, () => HttpResponse.json(issueDetail())),
    http.get(`${API}/members`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/projects/${PROJECT.id}/sprints`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/issues/${ISSUE.id}/comments`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${API}/issues/${ISSUE.id}/attachments`, () => HttpResponse.json({ data: [] })),
  );
  return { posts };
}

async function openBell() {
  const user = userEvent.setup();
  const view = renderApp(`/w/${SLUG}`);
  await user.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
  const panel = await screen.findByRole("region", { name: "Notifications" });
  await within(panel).findByText("Grace Hopper mentioned you on WEB-1 Issue number 1");
  return { user, panel, ...view };
}

describe("notification bell", () => {
  it("shows the unread count and describes each notification", async () => {
    setup();
    const { panel } = await openBell();
    expect(within(panel).getByText("“Can you check this?”")).toBeInTheDocument();
    expect(within(panel).getByText("Grace Hopper completed Sprint 7")).toBeInTheDocument();
    // No actor (for example a deleted user) still reads naturally.
    expect(within(panel).getByText("Someone commented on WEB-1 Issue number 1")).toBeInTheDocument();
    expect(within(panel).getAllByText("Unread:")).toHaveLength(2);
  });

  it("marks a notification read and opens its issue", async () => {
    const { posts } = setup();
    const { user, panel, router } = await openBell();
    await user.click(within(panel).getByText("Grace Hopper mentioned you on WEB-1 Issue number 1"));

    await waitFor(() => expect(posts).toContain("read:n-1"));
    expect(router.state.location.pathname).toBe(`/w/${SLUG}/p/${PROJECT.id}/board`);
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByDisplayValue("Issue number 1")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Notifications, 1 unread" })).toBeInTheDocument();
  });

  it("does not mark an already read notification again", async () => {
    const { posts } = setup();
    const { user, panel } = await openBell();
    await user.click(within(panel).getByText("Someone commented on WEB-1 Issue number 1"));
    await screen.findByRole("dialog");
    expect(posts).toEqual([]);
  });

  it("marks everything read", async () => {
    const { posts } = setup();
    const { user, panel } = await openBell();
    await user.click(within(panel).getByRole("button", { name: "Mark all read" }));
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
    expect(posts).toEqual(["read-all"]);
    await waitFor(() => expect(within(panel).queryAllByText("Unread:")).toHaveLength(0));
    expect(within(panel).getByRole("button", { name: "Mark all read" })).toBeDisabled();
  });

  it("closes with Escape", async () => {
    setup();
    const { user } = await openBell();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Notifications" })).not.toBeInTheDocument();
  });
});
