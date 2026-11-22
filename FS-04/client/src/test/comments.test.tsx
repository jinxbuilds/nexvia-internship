import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueComment, IssueDetail, Role } from "../api/types";
import { server } from "./server";
import { boardView, card, me, PROJECT, renderApp, SLUG, STATUS, workspace } from "./utils";

const API = `/api/w/${SLUG}`;
const ISSUE_ID = "i-1";
const ME = me();

function issueDetail(): IssueDetail {
  return {
    ...card(1, STATUS.todo.id, "a0"),
    projectId: PROJECT.id,
    number: 1,
    description: null,
    reporter: { id: ME.id, name: ME.name },
    status: { id: STATUS.todo.id, name: STATUS.todo.name, category: "TODO" },
    sprint: { id: "sp-1", name: "Sprint 7", state: "ACTIVE" },
    createdAt: "2026-11-20T10:00:00.000Z",
  };
}

let seq = 0;
function comment(body: string, authorId = ME.id, extra: Partial<IssueComment> = {}): IssueComment {
  seq += 1;
  return {
    id: `c-${seq}`,
    issueId: ISSUE_ID,
    body,
    createdAt: "2026-11-21T09:00:00.000Z",
    updatedAt: "2026-11-21T09:00:00.000Z",
    editedAt: null,
    author: { id: authorId, name: authorId === ME.id ? ME.name : "Grace Hopper" },
    ...extra,
  };
}

/** Board with one issue; clicking it opens the issue dialog with its comments. */
function setup(role: Role, pages: { data: IssueComment[]; nextCursor: string | null }[]) {
  const board = boardView();
  const requests: { method: string; url: URL; body: unknown }[] = [];
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: ME })),
    http.get(API, () => HttpResponse.json(workspace(role))),
    http.get(`${API}/projects/${PROJECT.id}`, () => HttpResponse.json(PROJECT)),
    http.get(`${API}/projects/${PROJECT.id}/boards`, () => HttpResponse.json({ data: [board] })),
    http.get(`${API}/boards/${board.id}`, () => HttpResponse.json(board)),
    http.get(`${API}/issues/${ISSUE_ID}`, () => HttpResponse.json(issueDetail())),
    http.get(`${API}/members`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/projects/${PROJECT.id}/sprints`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/issues/${ISSUE_ID}/attachments`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/issues/${ISSUE_ID}/comments`, ({ request }) => {
      const url = new URL(request.url);
      requests.push({ method: "GET", url, body: null });
      const cursor = url.searchParams.get("cursor");
      return HttpResponse.json(cursor ? pages[Number(cursor)] : pages[0]);
    }),
  );
  return { requests };
}

async function openIssue() {
  const user = userEvent.setup();
  renderApp(`/w/${SLUG}/p/${PROJECT.id}/board`);
  // The visually hidden "Open" button works for every role (cards are only draggable for contributors).
  await user.click(await screen.findByRole("button", { name: "Open WEB-1" }));
  const list = await screen.findByRole("list", { name: "Comments" });
  return { user, list };
}

afterEach(() => vi.restoreAllMocks());

describe("issue comments", () => {
  it("renders Markdown and strips scripts, event handlers and javascript: links", async () => {
    setup("MEMBER", [
      {
        data: [
          comment(
            [
              "**bold** and `code`",
              "",
              "- item one",
              "",
              '<script>window.__pwned = true</script><img src="x" onerror="window.__pwned = true">',
              "",
              "[click me](javascript:alert(1)) and [docs](https://example.com/docs)",
            ].join("\n"),
          ),
        ],
        nextCursor: null,
      },
    ]);
    const { list } = await openIssue();

    expect(within(list).getByText("bold").tagName).toBe("STRONG");
    expect(within(list).getByText("code").tagName).toBe("CODE");
    expect(within(list).getByText("item one").tagName).toBe("LI");

    expect(list.querySelector("script")).toBeNull();
    expect(list.querySelector("[onerror]")).toBeNull();
    expect(list.querySelector("img")).toBeNull();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();

    const bad = within(list).getByText("click me").closest("a");
    expect(bad?.getAttribute("href") ?? "").not.toMatch(/javascript:/i);
    const good = within(list).getByRole("link", { name: "docs" });
    expect(good).toHaveAttribute("href", "https://example.com/docs");
    expect(good).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("never loads Markdown images; they become plain links", async () => {
    setup("VIEWER", [
      {
        data: [comment("Look: ![tracking pixel](https://tracker.example/p.gif?u=1) ![](https://cdn.example/a.png)")],
        nextCursor: null,
      },
    ]);
    const { list } = await openIssue();

    expect(list.querySelector("img")).toBeNull();
    expect(document.querySelector('img[src*="tracker.example"]')).toBeNull();
    expect(within(list).getByRole("link", { name: "tracking pixel" })).toHaveAttribute(
      "href",
      "https://tracker.example/p.gif?u=1",
    );
    // No alt text: the URL itself is the link text.
    expect(within(list).getByRole("link", { name: "https://cdn.example/a.png" })).toHaveAttribute(
      "href",
      "https://cdn.example/a.png",
    );
  });

  it("shows the edited marker and loads older pages", async () => {
    const { requests } = setup("MEMBER", [
      {
        data: [comment("newest", ME.id, { editedAt: "2026-11-21T10:00:00.000Z" }), comment("middle")],
        nextCursor: "1",
      },
      { data: [comment("oldest")], nextCursor: null },
    ]);
    const { user, list } = await openIssue();

    const newest = within(list).getByText("newest").closest("li")!;
    expect(within(newest).getByText("(edited)")).toBeInTheDocument();
    expect(within(within(list).getByText("middle").closest("li")!).queryByText("(edited)")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Load older comments" }));
    expect(await within(list).findByText("oldest")).toBeInTheDocument();
    expect(
      within(list)
        .getAllByText(/newest|middle|oldest/)
        .map((el) => el.textContent),
    ).toEqual(["newest", "middle", "oldest"]);
    expect(screen.queryByRole("button", { name: "Load older comments" })).not.toBeInTheDocument();
    expect(requests.map((r) => r.url.searchParams.get("cursor"))).toEqual([null, "1"]);
  });

  it("lets a viewer read but not write", async () => {
    setup("VIEWER", [{ data: [comment("mine"), comment("theirs", "u-2")], nextCursor: null }]);
    const { list } = await openIssue();
    expect(within(list).getByText("theirs")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Add a comment" })).not.toBeInTheDocument();
    expect(screen.getByText(/can read comments but not add them/i)).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(list).queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("member: edits and deletes only their own comments", async () => {
    setup("MEMBER", [{ data: [comment("mine"), comment("theirs", "u-2")], nextCursor: null }]);
    const { list } = await openIssue();
    const mine = within(list).getByText("mine").closest("li")!;
    const theirs = within(list).getByText("theirs").closest("li")!;
    expect(within(mine).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(within(mine).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(within(theirs).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(theirs).queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("admin: deletes anyone's comment but edits only their own", async () => {
    setup("ADMIN", [{ data: [comment("theirs", "u-2")], nextCursor: null }]);
    const { list } = await openIssue();
    const theirs = within(list).getByText("theirs").closest("li")!;
    expect(within(theirs).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(theirs).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("posts, edits and deletes a comment", async () => {
    let comments: IssueComment[] = [comment("first draft")];
    const sent: { method: string; body: unknown }[] = [];
    setup("MEMBER", []);
    server.use(
      http.get(`${API}/issues/${ISSUE_ID}/comments`, () => HttpResponse.json({ data: comments, nextCursor: null })),
      http.post(`${API}/issues/${ISSUE_ID}/comments`, async ({ request }) => {
        const body = (await request.json()) as { body: string };
        sent.push({ method: "POST", body });
        comments = [comment(body.body), ...comments];
        return HttpResponse.json(comments[0], { status: 201 });
      }),
      http.patch(`${API}/comments/:id`, async ({ request, params }) => {
        const body = (await request.json()) as { body: string };
        sent.push({ method: "PATCH", body });
        comments = comments.map((c) =>
          c.id === params.id ? { ...c, body: body.body, editedAt: "2026-11-22T08:00:00.000Z" } : c,
        );
        return HttpResponse.json(comments.find((c) => c.id === params.id));
      }),
      http.delete(`${API}/comments/:id`, ({ params }) => {
        sent.push({ method: "DELETE", body: params.id });
        comments = comments.filter((c) => c.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { user, list } = await openIssue();

    await user.type(screen.getByRole("textbox", { name: "Add a comment" }), "Looks **good**");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    expect(await within(list).findByText("good")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Add a comment" })).toHaveValue("");

    const draft = within(list).getByText("first draft").closest("li")!;
    await user.click(within(draft).getByRole("button", { name: "Edit" }));
    const editor = within(draft).getByRole("textbox", { name: "Edit comment" });
    await user.clear(editor);
    await user.type(editor, "final text");
    await user.click(within(draft).getByRole("button", { name: "Save" }));
    const edited = (await within(list).findByText("final text")).closest("li")!;
    expect(within(edited).getByText("(edited)")).toBeInTheDocument();

    await user.click(within(edited).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(within(list).queryByText("final text")).toBeNull());

    expect(sent.map((s) => s.method)).toEqual(["POST", "PATCH", "DELETE"]);
    expect(sent[0]!.body).toEqual({ body: "Looks **good**" });
    expect(sent[1]!.body).toEqual({ body: "final text" });
  });
});
