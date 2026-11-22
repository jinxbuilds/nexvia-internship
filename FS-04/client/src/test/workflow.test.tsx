import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Role, Workflow } from "../api/types";
import { server } from "./server";
import { apiError, boardView, me, PROJECT, renderApp, SLUG, STATUS, workspace } from "./utils";

const URL_ = `/w/${SLUG}/p/${PROJECT.id}/settings/workflow`;
const API = `/api/w/${SLUG}`;

function workflowFixture(): Workflow {
  return {
    id: "wf-1",
    name: "Default workflow",
    projectId: PROJECT.id,
    statuses: [STATUS.todo, STATUS.progress, STATUS.done],
    transitions: [
      { id: "t-1", fromStatusId: STATUS.todo.id, toStatusId: STATUS.progress.id },
      { id: "t-2", fromStatusId: STATUS.progress.id, toStatusId: STATUS.done.id },
    ],
  };
}

function handlers(role: Role, wf = workflowFixture()) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const record = async (request: Request) => {
    const body = request.method === "DELETE" ? null : await request.json();
    calls.push({ method: request.method, url: request.url, body });
  };
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: me() })),
    http.get(API, () => HttpResponse.json(workspace(role))),
    http.get(`${API}/projects/${PROJECT.id}`, () => HttpResponse.json(PROJECT)),
    http.get(`${API}/projects/${PROJECT.id}/workflow`, () => HttpResponse.json(wf)),
  );
  return { calls, record, wf };
}

describe("workflow editor page", () => {
  it("is not available to members", async () => {
    handlers("MEMBER");
    renderApp(URL_);
    expect(await screen.findByText(/only workspace owners and admins can edit workflows/i)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("hides the board's Edit workflow link from members and shows it to admins", async () => {
    const board = boardView();
    for (const [role, visible] of [
      ["MEMBER", false],
      ["ADMIN", true],
    ] as const) {
      server.use(
        http.get("/api/auth/session", () => HttpResponse.json({ user: me() })),
        http.get(API, () => HttpResponse.json(workspace(role))),
        http.get(`${API}/projects/${PROJECT.id}`, () => HttpResponse.json(PROJECT)),
        http.get(`${API}/projects/${PROJECT.id}/boards`, () => HttpResponse.json({ data: [board] })),
        http.get(`${API}/boards/${board.id}`, () => HttpResponse.json(board)),
      );
      const view = renderApp(`/w/${SLUG}/p/${PROJECT.id}/board`);
      await screen.findByRole("region", { name: "To Do" });
      expect(Boolean(screen.queryByRole("link", { name: "Edit workflow" }))).toBe(visible);
      view.unmount();
    }
  });

  it("renames and re-categorises a status", async () => {
    const { calls, record, wf } = handlers("ADMIN");
    server.use(
      http.patch(`${API}/workflow-statuses/${STATUS.progress.id}`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({
          ...wf,
          statuses: [STATUS.todo, { ...STATUS.progress, name: "Doing", category: "TODO" }, STATUS.done],
        });
      }),
    );
    const user = userEvent.setup();
    renderApp(URL_);

    const name = await screen.findByRole("textbox", { name: "Name of In Progress" });
    await user.clear(name);
    await user.type(name, "Doing");
    await user.selectOptions(screen.getByRole("combobox", { name: "Category of In Progress" }), "TODO");
    const row = name.closest("li")!;
    await user.click(within(row as HTMLElement).getByRole("button", { name: "Save" }));

    await screen.findByRole("textbox", { name: "Name of Doing" });
    expect(calls).toEqual([
      { method: "PATCH", url: expect.stringContaining(STATUS.progress.id), body: { name: "Doing", category: "TODO" } },
    ]);
  });

  it("reorders statuses with the arrow buttons", async () => {
    const { calls, record, wf } = handlers("OWNER");
    server.use(
      http.post(`${API}/projects/${PROJECT.id}/workflow/statuses/reorder`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({ ...wf, statuses: [STATUS.progress, STATUS.todo, STATUS.done] });
      }),
    );
    const user = userEvent.setup();
    renderApp(URL_);

    expect(await screen.findByRole("button", { name: "Move To Do up" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move In Progress up" }));

    await waitFor(() =>
      expect(screen.getAllByRole("textbox", { name: /^Name of / }).map((el) => (el as HTMLInputElement).value)).toEqual([
        "In Progress",
        "To Do",
        "Done",
      ]),
    );
    expect(calls[0]!.body).toEqual({ statusIds: [STATUS.progress.id, STATUS.todo.id, STATUS.done.id] });
  });

  it("adds a status and shows a server rule violation", async () => {
    const { record, wf } = handlers("OWNER");
    server.use(
      http.post(`${API}/projects/${PROJECT.id}/workflow/statuses`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({ ...wf, statuses: [...wf.statuses, { id: "s-new", name: "QA", category: "IN_PROGRESS", position: 3 }] }, { status: 201 });
      }),
      http.patch(`${API}/workflow-statuses/${STATUS.done.id}`, () =>
        HttpResponse.json(apiError("WORKFLOW_CATEGORY_REQUIRED", "A workflow needs at least one status in each category; missing: DONE"), {
          status: 409,
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp(URL_);

    await user.type(await screen.findByRole("textbox", { name: "New status name" }), "QA");
    await user.click(screen.getByRole("button", { name: "Add status" }));
    expect(await screen.findByRole("textbox", { name: "Name of QA" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "New status name" })).toHaveValue("");

    await user.selectOptions(screen.getByRole("combobox", { name: "Category of Done" }), "IN_PROGRESS");
    const doneRow = screen.getByRole("textbox", { name: "Name of Done" }).closest("li") as HTMLElement;
    await user.click(within(doneRow).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/missing: DONE/)).toBeInTheDocument();
  });

  it("edits the transition matrix and saves the full set", async () => {
    const { calls, record, wf } = handlers("ADMIN");
    server.use(
      http.patch(`${API}/projects/${PROJECT.id}/workflow/transitions`, async ({ request }) => {
        await record(request);
        const body = (await calls.at(-1)!.body) as { transitions: { fromStatusId: string; toStatusId: string }[] };
        return HttpResponse.json({ ...wf, transitions: body.transitions.map((t, i) => ({ id: `n-${i}`, ...t })) });
      }),
    );
    const user = userEvent.setup();
    renderApp(URL_);

    const save = await screen.findByRole("button", { name: "Save transitions" });
    expect(save).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "To Do to In Progress" })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "To Do to To Do" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "To Do to In Progress" }));
    await user.click(screen.getByRole("checkbox", { name: "To Do to Done" }));
    await user.click(save);

    await waitFor(() => expect(save).toBeDisabled());
    const sent = (calls[0]!.body as { transitions: { fromStatusId: string; toStatusId: string }[] }).transitions;
    expect(sent).toHaveLength(2);
    expect(sent).toEqual(
      expect.arrayContaining([
        { fromStatusId: STATUS.progress.id, toStatusId: STATUS.done.id },
        { fromStatusId: STATUS.todo.id, toStatusId: STATUS.done.id },
      ]),
    );
    // "In Progress" can no longer be reached.
    expect(within(screen.getByRole("columnheader", { name: /In Progress/ })).getByText("no way in")).toBeInTheDocument();
  });

  it("deletes a status after choosing where its issues go", async () => {
    const { calls, record, wf } = handlers("OWNER");
    server.use(
      http.delete(`${API}/workflow-statuses/${STATUS.progress.id}`, async ({ request }) => {
        await record(request);
        return HttpResponse.json({ ...wf, statuses: [STATUS.todo, STATUS.done], transitions: [] });
      }),
    );
    const user = userEvent.setup();
    renderApp(URL_);

    await user.click(await screen.findByRole("button", { name: "Delete In Progress" }));
    const dialog = screen.getByRole("dialog", { name: "Delete “In Progress”" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Move its issues to" }), STATUS.done.id);
    await user.click(within(dialog).getByRole("button", { name: "Delete status" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("textbox", { name: "Name of In Progress" })).not.toBeInTheDocument();
    expect(new URL(calls[0]!.url).searchParams.get("moveToStatusId")).toBe(STATUS.done.id);
  });
});
