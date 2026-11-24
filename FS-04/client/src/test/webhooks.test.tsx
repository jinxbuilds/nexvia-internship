import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Role, Webhook, WebhookDelivery } from "../api/types";
import { server } from "./server";
import { apiError, me, PROJECT, renderApp, SLUG, workspace } from "./utils";

const API = `/api/w/${SLUG}`;
const EVENTS = ["issue.created", "issue.updated", "issue.moved", "comment.created", "sprint.started", "sprint.completed"];
const SECRET = "whsec_test_only_value";
const now = "2026-11-24T09:00:00.000Z";

function webhook(extra: Partial<Webhook> = {}): Webhook {
  return {
    id: "wh-1",
    url: "https://hooks.example.com/fs04",
    events: ["issue.created"],
    enabled: true,
    consecutiveFailures: 0,
    disabledReason: null,
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

function delivery(extra: Partial<WebhookDelivery> = {}): WebhookDelivery {
  return {
    id: "d-1",
    eventId: null,
    eventType: "ping",
    status: "SUCCEEDED",
    attempts: 1,
    responseStatus: 200,
    durationMs: 87,
    error: null,
    lastAttemptAt: now,
    deliveredAt: now,
    createdAt: now,
    ...extra,
  };
}

function setup(role: Role, initial: Webhook[] = []) {
  const state = { webhooks: initial, deliveries: [] as WebhookDelivery[] };
  const requests: { method: string; path: string; body: unknown }[] = [];
  const record = async (request: Request) => {
    const url = new URL(request.url);
    const text = await request.text();
    requests.push({ method: request.method, path: url.pathname.replace(API, ""), body: text ? JSON.parse(text) : null });
  };
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: me() })),
    http.get(API, () => HttpResponse.json(workspace(role))),
    http.get(`${API}/projects`, () => HttpResponse.json({ data: [PROJECT] })),
    http.get(`${API}/webhooks`, () => HttpResponse.json({ data: state.webhooks, events: EVENTS })),
    http.post(`${API}/webhooks`, async ({ request }) => {
      await record(request);
      const body = requests.at(-1)!.body as { url: string; events: Webhook["events"] };
      if (body.url.includes("169.254.169.254")) {
        return HttpResponse.json(apiError("UNSAFE_WEBHOOK_URL", "The URL resolves to a non-public address"), { status: 400 });
      }
      const created = webhook({ url: body.url, events: body.events });
      state.webhooks = [created];
      return HttpResponse.json({ ...created, secret: SECRET }, { status: 201 });
    }),
    http.patch(`${API}/webhooks/:id`, async ({ request }) => {
      await record(request);
      state.webhooks = state.webhooks.map((w) => ({ ...w, enabled: true, consecutiveFailures: 0, disabledReason: null }));
      return HttpResponse.json(state.webhooks[0]);
    }),
    http.post(`${API}/webhooks/:id/test`, async ({ request }) => {
      await record(request);
      const d = delivery({ status: "PENDING", attempts: 0, responseStatus: null, durationMs: null, lastAttemptAt: null, deliveredAt: null });
      state.deliveries = [d];
      return HttpResponse.json(d, { status: 202 });
    }),
    http.get(`${API}/webhooks/:id/deliveries`, () => HttpResponse.json({ data: state.deliveries })),
  );
  return { state, requests };
}

afterEach(() => vi.restoreAllMocks());

describe("webhook settings", () => {
  it("validates the form, creates an endpoint and shows its secret once", async () => {
    const { requests } = setup("ADMIN");
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/webhooks`);
    const form = await screen.findByRole("form", { name: "Add webhook" });

    await user.type(within(form).getByLabelText("Endpoint URL"), "ftp://files.example.com");
    await user.click(within(form).getByRole("button", { name: "Add webhook" }));
    expect(await within(form).findByText("Enter a full http:// or https:// URL")).toBeInTheDocument();
    expect(within(form).getByText("Choose at least one event")).toBeInTheDocument();
    expect(requests).toEqual([]);

    await user.clear(within(form).getByLabelText("Endpoint URL"));
    await user.type(within(form).getByLabelText("Endpoint URL"), "https://hooks.example.com/fs04");
    await user.click(within(form).getByLabelText("issue.created"));
    await user.click(within(form).getByLabelText("sprint.completed"));
    await user.click(within(form).getByRole("button", { name: "Add webhook" }));

    const dialog = await screen.findByRole("dialog", { name: "Signing secret" });
    expect(within(dialog).getByLabelText("Secret")).toHaveValue(SECRET);
    expect(requests).toEqual([
      { method: "POST", path: "/webhooks", body: { url: "https://hooks.example.com/fs04", events: ["issue.created", "sprint.completed"] } },
    ]);

    await user.click(within(dialog).getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Webhooks" });
    expect(within(list).getByText("https://hooks.example.com/fs04")).toBeInTheDocument();
    // The secret is not shown anywhere once the dialog is closed.
    expect(screen.queryByDisplayValue(SECRET)).not.toBeInTheDocument();
  });

  it("shows why the server refused a URL", async () => {
    setup("OWNER");
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/webhooks`);
    const form = await screen.findByRole("form", { name: "Add webhook" });
    await user.type(within(form).getByLabelText("Endpoint URL"), "https://169.254.169.254/latest");
    await user.click(within(form).getByLabelText("issue.created"));
    await user.click(within(form).getByRole("button", { name: "Add webhook" }));
    expect(await screen.findByText("The URL resolves to a non-public address")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains an automatically disabled endpoint and enables it again", async () => {
    const reason = "Disabled automatically after 5 deliveries in a row failed";
    const { requests } = setup("ADMIN", [webhook({ enabled: false, consecutiveFailures: 5, disabledReason: reason })]);
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/webhooks`);
    const list = await screen.findByRole("list", { name: "Webhooks" });
    expect(within(list).getByText(new RegExp(reason))).toBeInTheDocument();
    expect(within(list).getByText("Disabled")).toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: "Enable" }));
    await waitFor(() => expect(within(list).getByText("Enabled")).toBeInTheDocument());
    expect(within(list).queryByText(new RegExp(reason))).not.toBeInTheDocument();
    expect(requests).toEqual([{ method: "PATCH", path: "/webhooks/wh-1", body: { enabled: true } }]);
  });

  it("sends a test ping and shows it in the delivery log", async () => {
    const { requests, state } = setup("ADMIN", [webhook()]);
    const user = userEvent.setup();
    renderApp(`/w/${SLUG}/settings/webhooks`);
    const list = await screen.findByRole("list", { name: "Webhooks" });
    await user.click(within(list).getByRole("button", { name: "Send test ping" }));

    const log = await within(list).findByRole("table", { name: "Deliveries" });
    expect(await within(log).findByText("Queued")).toBeInTheDocument();
    expect(requests).toEqual([{ method: "POST", path: "/webhooks/wh-1/test", body: {} }]);

    // A failed delivery shows its status code and error.
    state.deliveries = [delivery({ status: "FAILED", attempts: 5, responseStatus: 500, error: "HTTP 500" })];
    await user.click(within(list).getByRole("button", { name: "Hide deliveries" }));
    await user.click(within(list).getByRole("button", { name: "Show deliveries" }));
    const refreshed = await within(list).findByRole("table", { name: "Deliveries" });
    expect(await within(refreshed).findByText("HTTP 500")).toBeInTheDocument();
    expect(within(refreshed).getByText("Failed")).toBeInTheDocument();
  });

  it("is hidden from members and redirects them away", async () => {
    setup("MEMBER");
    const view = renderApp(`/w/${SLUG}/settings/webhooks`);
    await waitFor(() => expect(view.router.state.location.pathname).toBe(`/w/${SLUG}`));
    await screen.findAllByRole("link", { name: "Members" });
    expect(screen.queryByRole("link", { name: "Webhooks" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Reports" }).length).toBeGreaterThan(0);
  });
});
