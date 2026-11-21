import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardView, Role } from "../api/types";
import { server } from "./server";
import { apiError, boardView, me, PROJECT, renderApp, SLUG, workspace } from "./utils";

const BOARD_URL = `/w/${SLUG}/p/${PROJECT.id}/board`;

function boardHandlers(role: Role, board: BoardView) {
  const state = { board, moves: [] as unknown[] };
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: me() })),
    http.get(`/api/w/${SLUG}`, () => HttpResponse.json(workspace(role))),
    http.get(`/api/w/${SLUG}/projects/${PROJECT.id}`, () => HttpResponse.json(PROJECT)),
    http.get(`/api/w/${SLUG}/projects/${PROJECT.id}/boards`, () =>
      HttpResponse.json({ data: [{ id: board.id, projectId: PROJECT.id, name: board.name, kind: board.kind, createdAt: board.createdAt, updatedAt: board.updatedAt }] }),
    ),
    http.get(`/api/w/${SLUG}/boards/${board.id}`, () => HttpResponse.json(state.board)),
  );
  return state;
}

const column = (name: string) => screen.getByRole("region", { name });
const keysIn = (name: string) => within(column(name)).queryAllByText(/^WEB-\d+$/).map((el) => el.textContent);

/**
 * jsdom has no layout, so dnd-kit cannot measure anything. Give columns and cards
 * fixed positions (columns side by side, cards stacked) so keyboard dragging works.
 */
function mockLayout() {
  const original = Element.prototype.getBoundingClientRect;
  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element): DOMRect {
    // The drag overlay starts where the dragged card is.
    if (this.matches("[data-drag-overlay]") || this.querySelector(":scope > [data-drag-overlay]")) {
      const dragged = document.querySelector("li[data-issue-id].opacity-40");
      if (dragged) return dragged.getBoundingClientRect();
    }
    const section = this.closest("section[data-status-id]");
    if (!section) return original.call(this);
    const columns = [...document.querySelectorAll("section[data-status-id]")];
    const left = columns.indexOf(section) * 300;
    if (this.matches("li[data-issue-id]")) {
      const index = [...section.querySelectorAll("li[data-issue-id]")].indexOf(this);
      return rect(left + 10, 60 + index * 100, 260, 90);
    }
    if (this.matches("ul")) return rect(left, 40, 280, 760);
    return rect(left, 0, 280, 800);
  });
}

// dnd-kit attaches its keyboard listeners in a timeout, so let timers run between keys.
const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

/** Picks a card up with the keyboard, moves it one column right and drops it. */
async function keyboardMoveRight(key: string) {
  const card = screen.getByRole("button", { name: new RegExp(`^${key}:`) });
  card.focus();
  fireEvent.keyDown(card, { key: " ", code: "Space" });
  await tick();
  fireEvent.keyDown(card, { key: "ArrowRight", code: "ArrowRight" });
  await tick();
  fireEvent.keyDown(card, { key: " ", code: "Space" });
  await tick();
}

describe("Kanban board", () => {
  beforeEach(mockLayout);
  afterEach(() => vi.restoreAllMocks());

  it("renders one column per workflow status with its cards in order", async () => {
    boardHandlers("OWNER", boardView());
    renderApp(BOARD_URL);

    expect(await screen.findByRole("region", { name: "To Do" })).toBeInTheDocument();
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["To Do", "In Progress", "Done"]);
    expect(keysIn("To Do")).toEqual(["WEB-1", "WEB-2"]);
    expect(keysIn("In Progress")).toEqual(["WEB-3"]);
    expect(within(column("Done")).getByText("No issues")).toBeInTheDocument();
    expect(screen.getByText("Sprint 7")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create issue" })).toBeInTheDocument();
  });

  it("shows an empty state for a scrum board without an active sprint", async () => {
    boardHandlers("OWNER", boardView({ activeSprint: null, columns: boardView().columns.map((c) => ({ ...c, issues: [] })) }));
    renderApp(BOARD_URL);

    expect(await screen.findByText("No active sprint")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /start a sprint in the backlog/i })).toHaveAttribute(
      "href",
      `/w/${SLUG}/p/${PROJECT.id}/backlog`,
    );
  });

  it("is read-only for viewers: no create button and no draggable cards", async () => {
    boardHandlers("VIEWER", boardView());
    renderApp(BOARD_URL);

    expect(await screen.findByText("WEB-1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create issue" })).not.toBeInTheDocument();
    expect(document.querySelectorAll('[aria-roledescription="sortable"]')).toHaveLength(0);
    expect(screen.getByText(/read-only access/i)).toBeInTheDocument();
  });

  it("keeps a successful move and sends the new position to the server", async () => {
    const state = boardHandlers("OWNER", boardView());
    server.use(
      http.post(`/api/w/${SLUG}/issues/:issueId/move`, async ({ request, params }) => {
        state.moves.push({ issueId: params.issueId, ...((await request.json()) as object) });
        // The server now has the issue in its new column.
        const b = boardView();
        const [moved] = b.columns[0]!.issues.splice(0, 1);
        b.columns[1]!.issues.push({ ...moved!, statusId: b.columns[1]!.status.id });
        state.board = b;
        return HttpResponse.json({ ...moved, statusId: b.columns[1]!.status.id });
      }),
    );
    renderApp(BOARD_URL);
    await screen.findByRole("region", { name: "To Do" });

    await keyboardMoveRight("WEB-1");

    await waitFor(() => expect(state.moves).toHaveLength(1));
    expect(state.moves[0]).toMatchObject({ issueId: "i-1", statusId: "s-progress" });
    await waitFor(() => expect(keysIn("In Progress")).toContain("WEB-1"));
    expect(keysIn("To Do")).toEqual(["WEB-2"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("moves the card immediately and rolls it back when the server rejects the move", async () => {
    boardHandlers("OWNER", boardView());
    let respond!: () => void;
    const responded = new Promise<void>((resolve) => (respond = resolve));
    server.use(
      http.post(`/api/w/${SLUG}/issues/:issueId/move`, async () => {
        await responded;
        return HttpResponse.json(
          apiError("ILLEGAL_TRANSITION", 'Moving an issue from "To Do" to "In Progress" is not allowed by the workflow'),
          { status: 409 },
        );
      }),
    );
    renderApp(BOARD_URL);
    await screen.findByRole("region", { name: "To Do" });

    await keyboardMoveRight("WEB-1");

    // Optimistic: the card is already in the target column while the request is pending.
    await waitFor(() => expect(keysIn("In Progress")).toContain("WEB-1"));
    expect(keysIn("To Do")).toEqual(["WEB-2"]);

    respond();

    // Rolled back to its original column and position, with the server's reason shown.
    await waitFor(() => expect(keysIn("To Do")).toEqual(["WEB-1", "WEB-2"]));
    expect(keysIn("In Progress")).toEqual(["WEB-3"]);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      'Move rejected: Moving an issue from "To Do" to "In Progress" is not allowed by the workflow',
    );
  });

  it("explains a permission error (403) and rolls back", async () => {
    boardHandlers("OWNER", boardView());
    server.use(
      http.post(`/api/w/${SLUG}/issues/:issueId/move`, () =>
        HttpResponse.json(apiError("FORBIDDEN", "You do not have permission to do this"), { status: 403 }),
      ),
    );
    renderApp(BOARD_URL);
    await screen.findByRole("region", { name: "To Do" });

    await keyboardMoveRight("WEB-1");

    expect(await screen.findByRole("alert")).toHaveTextContent("you do not have permission to move issues");
    expect(keysIn("To Do")).toEqual(["WEB-1", "WEB-2"]);
  });
});
