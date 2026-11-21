import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "./server";
import { apiError, me, renderApp, SLUG, workspace } from "./utils";

/** A tiny stateful stand-in for the auth endpoints. */
function authHandlers(options: { signedIn: boolean }) {
  const state = { signedIn: options.signedIn, loginBodies: [] as unknown[] };
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: state.signedIn ? me() : null })),
    http.post("/api/auth/login", async ({ request }) => {
      const body = (await request.json()) as { email: string; password: string };
      state.loginBodies.push(body);
      if (body.password !== "correct-password") {
        return HttpResponse.json(apiError("UNAUTHORIZED", "Invalid email or password"), { status: 401 });
      }
      state.signedIn = true;
      return HttpResponse.json(me());
    }),
    http.post("/api/auth/logout", () => {
      state.signedIn = false;
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`/api/w/${SLUG}`, () => HttpResponse.json(workspace("OWNER"))),
    http.get(`/api/w/${SLUG}/projects`, () => HttpResponse.json({ data: [] })),
    http.get(`/api/w/${SLUG}/members`, () =>
      HttpResponse.json({ data: [{ userId: "u-1", name: "Ada Lovelace", email: "ada@example.test", role: "OWNER", joinedAt: "2026-11-01T00:00:00.000Z" }] }),
    ),
  );
  return state;
}

describe("auth flow", () => {
  it("restores the session on page load and opens the first workspace", async () => {
    authHandlers({ signedIn: true });
    const { router } = renderApp("/");

    expect(await screen.findByRole("heading", { name: "Acme · Projects" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/w/${SLUG}`);
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
  });

  it("redirects a signed-out visitor to login and returns them after signing in", async () => {
    const state = authHandlers({ signedIn: false });
    const user = userEvent.setup();
    const { router } = renderApp(`/w/${SLUG}/members`);

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent(`/w/${SLUG}/members`)}`);

    await user.type(screen.getByLabelText("Email"), "ada@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Members" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/w/${SLUG}/members`);
    expect(state.loginBodies).toEqual([{ email: "ada@example.test", password: "correct-password" }]);
  });

  it("shows the server's message when the password is wrong and stays on the login page", async () => {
    authHandlers({ signedIn: false });
    const user = userEvent.setup();
    const { router } = renderApp("/login");

    await user.type(await screen.findByLabelText("Email"), "ada@example.test");
    await user.type(screen.getByLabelText("Password"), "nope");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Invalid email or password")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/login");
  });

  it("validates the form before calling the server", async () => {
    const state = authHandlers({ signedIn: false });
    const user = userEvent.setup();
    renderApp("/login");

    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Email is required")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();
    expect(state.loginBodies).toHaveLength(0);
  });

  it("logs out and returns to the login page", async () => {
    const state = authHandlers({ signedIn: true });
    const user = userEvent.setup();
    const { router } = renderApp(`/w/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Log out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(state.signedIn).toBe(false);
  });
});
