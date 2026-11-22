import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, IssueDetail, Role } from "../api/types";
import { startDownload } from "../lib/download";
import { server } from "./server";
import { apiError, boardView, card, me, PROJECT, renderApp, SLUG, STATUS, workspace } from "./utils";

vi.mock("../lib/download", () => ({ startDownload: vi.fn() }));

const API = `/api/w/${SLUG}`;
const ISSUE_ID = "i-1";
const ME = me();
const S3_URL = "https://fs04-attachments.s3.ap-southeast-2.amazonaws.com/workspaces/ws-1/issues/i-1/a-new/report.pdf";

function attachment(id: string, fileName: string, uploaderId = ME.id): Attachment {
  return {
    id,
    issueId: ISSUE_ID,
    fileName,
    contentType: "application/pdf",
    sizeBytes: 2048,
    status: "READY",
    createdAt: "2026-11-21T09:00:00.000Z",
    confirmedAt: "2026-11-21T09:00:01.000Z",
    uploader: { id: uploaderId, name: uploaderId === ME.id ? ME.name : "Grace Hopper" },
  };
}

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

function setup(role: Role, initial: Attachment[]) {
  const state = { attachments: initial, calls: [] as { method: string; url: string; body?: unknown }[] };
  const board = boardView();
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: ME })),
    http.get(API, () => HttpResponse.json(workspace(role))),
    http.get(`${API}/projects/${PROJECT.id}`, () => HttpResponse.json(PROJECT)),
    http.get(`${API}/projects/${PROJECT.id}/boards`, () => HttpResponse.json({ data: [board] })),
    http.get(`${API}/boards/${board.id}`, () => HttpResponse.json(board)),
    http.get(`${API}/issues/${ISSUE_ID}`, () => HttpResponse.json(issueDetail())),
    http.get(`${API}/members`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/projects/${PROJECT.id}/sprints`, () => HttpResponse.json({ data: [] })),
    http.get(`${API}/issues/${ISSUE_ID}/comments`, () => HttpResponse.json({ data: [], nextCursor: null })),
    http.get(`${API}/issues/${ISSUE_ID}/attachments`, () => HttpResponse.json({ data: state.attachments })),
  );
  return state;
}

async function openIssue() {
  const user = userEvent.setup({ applyAccept: false });
  renderApp(`/w/${SLUG}/p/${PROJECT.id}/board`);
  await user.click(await screen.findByRole("button", { name: "Open WEB-1" }));
  await screen.findByRole("heading", { name: "Attachments" });
  return user;
}

/** The `credentials` option of the fetch call whose URL ends with `url` (the session cookie must never go to S3). */
function credentialsFor(spy: { mock: { calls: unknown[][] } }, url: string) {
  const call = spy.mock.calls.find(([input]) => String(input instanceof Request ? input.url : input).endsWith(url));
  return (call?.[1] as RequestInit | undefined)?.credentials;
}

const pdfFile = (name = "report.pdf", size = 2048) => new File([new Uint8Array(size)], name, { type: "application/pdf" });

beforeEach(() => vi.mocked(startDownload).mockReset());
afterEach(() => vi.restoreAllMocks());

describe("issue attachments", () => {
  it("uploads to a presigned S3 URL without credentials, then confirms", async () => {
    const state = setup("MEMBER", []);
    server.use(
      http.post(`${API}/issues/${ISSUE_ID}/attachments`, async ({ request }) => {
        state.calls.push({ method: "POST", url: request.url, body: await request.json() });
        return HttpResponse.json(
          {
            attachment: { ...attachment("a-new", "report.pdf"), status: "PENDING" },
            upload: {
              method: "PUT",
              url: S3_URL,
              headers: { "Content-Type": "application/pdf" },
              confirmUrl: `${API}/attachments/a-new/confirm`,
            },
          },
          { status: 201 },
        );
      }),
      http.put(S3_URL, async ({ request }) => {
        state.calls.push({ method: "PUT", url: request.url, body: (await request.arrayBuffer()).byteLength });
        expect(request.headers.get("content-type")).toBe("application/pdf");
        expect(request.headers.get("cookie")).toBeNull();
        return new HttpResponse(null, { status: 200 });
      }),
      http.post(`${API}/attachments/a-new/confirm`, ({ request }) => {
        state.calls.push({ method: "POST", url: request.url });
        state.attachments = [attachment("a-new", "report.pdf")];
        return HttpResponse.json(state.attachments[0]);
      }),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const user = await openIssue();

    await user.upload(screen.getByLabelText("Attach a file"), pdfFile());
    const list = await screen.findByRole("list", { name: "Attachments" });
    expect(within(list).getByText("report.pdf")).toBeInTheDocument();
    expect(within(list).getByText(/2\.0 KB/)).toBeInTheDocument();

    expect(state.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      `POST ${API}/issues/${ISSUE_ID}/attachments`,
      "PUT /workspaces/ws-1/issues/i-1/a-new/report.pdf",
      `POST ${API}/attachments/a-new/confirm`,
    ]);
    expect(state.calls[0]!.body).toEqual({ fileName: "report.pdf", contentType: "application/pdf", sizeBytes: 2048 });
    expect(state.calls[1]!.body).toBe(2048);
    expect(credentialsFor(fetchSpy, S3_URL)).toBe("omit");
  });

  it("uploads through the API with the local driver (no separate confirm)", async () => {
    const state = setup("OWNER", []);
    server.use(
      http.post(`${API}/issues/${ISSUE_ID}/attachments`, () =>
        HttpResponse.json(
          {
            attachment: { ...attachment("a-loc", "notes.txt"), status: "PENDING" },
            upload: {
              method: "PUT",
              url: `${API}/attachments/a-loc/content`,
              headers: { "Content-Type": "application/octet-stream" },
              confirmUrl: null,
            },
          },
          { status: 201 },
        ),
      ),
      http.put(`${API}/attachments/a-loc/content`, ({ request }) => {
        state.calls.push({ method: "PUT", url: request.url });
        state.attachments = [{ ...attachment("a-loc", "notes.txt"), contentType: "text/plain" }];
        return HttpResponse.json(state.attachments[0]);
      }),
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const user = await openIssue();
    await user.upload(screen.getByLabelText("Attach a file"), new File(["hello"], "notes.txt", { type: "text/plain" }));
    expect(await screen.findByText("notes.txt")).toBeInTheDocument();
    expect(state.calls).toHaveLength(1);
    expect(credentialsFor(fetchSpy, `${API}/attachments/a-loc/content`)).toBe("include");
  });

  it("refuses disallowed types and files over 10 MB before contacting the server", async () => {
    const state = setup("MEMBER", []);
    server.use(
      http.post(`${API}/issues/${ISSUE_ID}/attachments`, () => {
        state.calls.push({ method: "POST", url: "" });
        return HttpResponse.json(apiError("UNEXPECTED", "should not be called"), { status: 500 });
      }),
    );
    const user = await openIssue();

    await user.upload(screen.getByLabelText("Attach a file"), new File(["MZ"], "setup.exe", { type: "application/octet-stream" }));
    expect(await screen.findByText(/This file type is not allowed/)).toBeInTheDocument();

    const big = pdfFile("huge.pdf", 1);
    Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
    await user.upload(screen.getByLabelText("Attach a file"), big);
    expect(await screen.findByText("Files can be at most 10 MB.")).toBeInTheDocument();
    expect(state.calls).toEqual([]);
  });

  it("shows a storage error and does not confirm when the S3 upload fails", async () => {
    const state = setup("MEMBER", []);
    server.use(
      http.post(`${API}/issues/${ISSUE_ID}/attachments`, () =>
        HttpResponse.json(
          {
            attachment: { ...attachment("a-x", "report.pdf"), status: "PENDING" },
            upload: { method: "PUT", url: S3_URL, headers: { "Content-Type": "application/pdf" }, confirmUrl: `${API}/attachments/a-x/confirm` },
          },
          { status: 201 },
        ),
      ),
      http.put(S3_URL, () => new HttpResponse("<Error><Code>SignatureDoesNotMatch</Code></Error>", { status: 403 })),
      http.post(`${API}/attachments/a-x/confirm`, () => {
        state.calls.push({ method: "POST", url: "confirm" });
        return HttpResponse.json({});
      }),
    );
    const user = await openIssue();
    await user.upload(screen.getByLabelText("Attach a file"), pdfFile());
    expect(await screen.findByText("The upload failed (403)")).toBeInTheDocument();
    expect(state.calls).toEqual([]);
  });

  it("downloads through a freshly issued URL", async () => {
    setup("VIEWER", [attachment("a-1", "spec.pdf", "u-2")]);
    server.use(
      http.get(`${API}/attachments/a-1/download`, () =>
        HttpResponse.json({ url: `${S3_URL}?X-Amz-Expires=60`, expiresAt: "2026-11-22T10:01:00.000Z" }),
      ),
    );
    const user = await openIssue();
    await user.click(await screen.findByRole("button", { name: "Download spec.pdf" }));
    await waitFor(() => expect(startDownload).toHaveBeenCalledWith(`${S3_URL}?X-Amz-Expires=60`));
  });

  it("viewer: can download but not upload or delete", async () => {
    setup("VIEWER", [attachment("a-1", "spec.pdf", ME.id)]);
    await openIssue();
    expect(await screen.findByRole("button", { name: "Download spec.pdf" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Attach a file")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Attach file" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete spec.pdf" })).not.toBeInTheDocument();
  });

  it("member deletes only their own attachments; admin deletes any", async () => {
    const state = setup("MEMBER", [attachment("a-mine", "mine.pdf"), attachment("a-theirs", "theirs.pdf", "u-2")]);
    server.use(
      http.delete(`${API}/attachments/:id`, ({ params }) => {
        state.attachments = state.attachments.filter((a) => a.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = await openIssue();
    expect(await screen.findByRole("button", { name: "Delete mine.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete theirs.pdf" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete mine.pdf" }));
    await waitFor(() => expect(screen.queryByText("mine.pdf")).not.toBeInTheDocument());
  });

  it("admin sees Delete on other people's attachments", async () => {
    setup("ADMIN", [attachment("a-theirs", "theirs.pdf", "u-2")]);
    await openIssue();
    expect(await screen.findByRole("button", { name: "Delete theirs.pdf" })).toBeInTheDocument();
  });
});
