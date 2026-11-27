import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { BoardView, IssueCard, Me, Permission, Role, Workspace } from "../api/types";
import { routes } from "../routes";

/** Renders the real app routes at `path` with a fresh query cache. */
export function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, queryClient };
}

/** Error body in the server's format. */
export const apiError = (code: string, message: string) => ({ error: { code, message } });

// ---- fixtures shaped like real API responses ----

export const SLUG = "acme";
const now = "2026-11-20T10:00:00.000Z";

export function me(overrides: Partial<Me> = {}): Me {
  return {
    id: "u-1",
    email: "ada@example.test",
    name: "Ada Lovelace",
    createdAt: now,
    workspaces: [{ id: "ws-1", name: "Acme", slug: SLUG, role: "OWNER" }],
    ...overrides,
  };
}

const ALL_PERMISSIONS: Record<Role, Permission[]> = {
  OWNER: [
    "workspace:read", "workspace:update", "workspace:delete", "member:read", "member:manage",
    "project:read", "project:write", "board:read", "board:write", "workflow:write", "sprint:read", "sprint:write",
    "issue:read", "issue:write", "issue:delete", "comment:read", "comment:write", "comment:moderate",
    "attachment:read", "attachment:write", "attachment:moderate", "audit:read", "report:read", "webhook:manage", "billing:read", "billing:manage",
  ],
  ADMIN: [
    "workspace:read", "member:read", "member:manage", "project:read", "project:write", "board:read",
    "board:write", "workflow:write", "sprint:read", "sprint:write", "issue:read", "issue:write", "issue:delete",
    "comment:read", "comment:write", "comment:moderate", "attachment:read", "attachment:write",
    "attachment:moderate", "audit:read", "report:read", "webhook:manage", "billing:read",
  ],
  MEMBER: ["workspace:read", "member:read", "project:read", "board:read", "sprint:read", "issue:read", "issue:write",
    "comment:read", "comment:write", "attachment:read", "attachment:write", "report:read", "billing:read"],
  VIEWER: ["workspace:read", "member:read", "project:read", "board:read", "sprint:read", "issue:read", "comment:read",
    "attachment:read", "report:read", "billing:read"],
};

export function workspace(role: Role = "OWNER"): Workspace {
  return { id: "ws-1", name: "Acme", slug: SLUG, role, permissions: ALL_PERMISSIONS[role], createdAt: now, updatedAt: now };
}

export const PROJECT = { id: "p-1", key: "WEB", name: "Website", description: null, createdAt: now, updatedAt: now };
export const STATUS = {
  todo: { id: "s-todo", name: "To Do", category: "TODO" as const, position: 0 },
  progress: { id: "s-progress", name: "In Progress", category: "IN_PROGRESS" as const, position: 1 },
  done: { id: "s-done", name: "Done", category: "DONE" as const, position: 2 },
};

export function card(n: number, statusId: string, rank: string): IssueCard {
  return {
    id: `i-${n}`,
    key: `WEB-${n}`,
    title: `Issue number ${n}`,
    type: "TASK",
    priority: "MEDIUM",
    storyPoints: n,
    statusId,
    rank,
    sprintId: "sp-1",
    assigneeId: null,
    assignee: null,
    updatedAt: now,
  };
}

/** Scrum board with an active sprint: To Do [WEB-1, WEB-2], In Progress [WEB-3], Done []. */
export function boardView(overrides: Partial<BoardView> = {}): BoardView {
  return {
    id: "b-1",
    projectId: PROJECT.id,
    name: "WEB board",
    kind: "SCRUM",
    createdAt: now,
    updatedAt: now,
    activeSprint: { id: "sp-1", name: "Sprint 7", endDate: "2026-12-01T00:00:00.000Z" },
    transitions: [
      { id: "t-1", fromStatusId: STATUS.todo.id, toStatusId: STATUS.progress.id },
      { id: "t-2", fromStatusId: STATUS.progress.id, toStatusId: STATUS.todo.id },
      { id: "t-3", fromStatusId: STATUS.progress.id, toStatusId: STATUS.done.id },
    ],
    columns: [
      { status: STATUS.todo, issues: [card(1, STATUS.todo.id, "a0"), card(2, STATUS.todo.id, "a1")] },
      { status: STATUS.progress, issues: [card(3, STATUS.progress.id, "a0")] },
      { status: STATUS.done, issues: [] },
    ],
    ...overrides,
  };
}
