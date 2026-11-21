import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { User } from "../api/types";
import { server } from "./server";
import { apiError, makeUser, renderApp } from "./utils";

/** A small stateful stand-in for the auth endpoints plus the pages they lead to. */
function authApi(initial: User | null) {
  const state = { user: initial, loginBodies: [] as unknown[], registerBodies: [] as unknown[] };
  server.use(
    http.get("/api/auth/session", () => HttpResponse.json({ user: state.user })),
    http.post("/api/auth/login", async ({ request }) => {
      const body = (await request.json()) as { email: string; password: string };
      state.loginBodies.push(body);
      if (body.password !== "correct-password") {
        return HttpResponse.json(apiError("UNAUTHORIZED", "Invalid email or password"), { status: 401 });
      }
      state.user = makeUser(body.email.startsWith("ivy") ? "INSTRUCTOR" : "STUDENT", { email: body.email });
      return HttpResponse.json(state.user);
    }),
    http.post("/api/auth/register", async ({ request }) => {
      const body = (await request.json()) as { email: string; name: string; role: "STUDENT" | "INSTRUCTOR" };
      state.registerBodies.push(body);
      if (body.email === "taken@example.test") {
        return HttpResponse.json(apiError("EMAIL_TAKEN", "An account with this email already exists"), { status: 409 });
      }
      state.user = makeUser(body.role, { email: body.email, name: body.name });
      return HttpResponse.json(state.user, { status: 201 });
    }),
    http.post("/api/auth/logout", () => {
      state.user = null;
      return new HttpResponse(null, { status: 204 });
    }),
    http.get("/api/learn/enrollments", () => HttpResponse.json({ data: [] })),
    http.get("/api/instructor/courses", () => HttpResponse.json({ data: [] })),
    http.get("/api/admin/courses", () => HttpResponse.json({ data: [] })),
    http.get("/api/courses", () => HttpResponse.json({ data: [], page: 1, pageSize: 12, total: 0 })),
    http.get("/api/courses/categories", () => HttpResponse.json({ data: [] })),
  );
  return state;
}

describe("auth flow", () => {
  it("restores the session on page load and shows role-based navigation", async () => {
    authApi(makeUser("INSTRUCTOR"));
    renderApp("/teach");

    expect(await screen.findByRole("heading", { name: "My courses" })).toBeInTheDocument();
    expect(screen.getByText("Ivy Instructor")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(nav).toHaveTextContent("Teach");
    expect(nav).not.toHaveTextContent("My learning");
    expect(nav).not.toHaveTextContent("Review queue");
  });

  it("sends a signed-out visitor to login and back to the page they wanted", async () => {
    const state = authApi(null);
    const user = userEvent.setup();
    const { router } = renderApp("/my-learning");

    expect(await screen.findByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent("/my-learning")}`);

    await user.type(screen.getByLabelText("Email"), "sam@example.test");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");

    await user.clear(screen.getByLabelText("Password"));
    await user.type(screen.getByLabelText("Password"), "correct-password");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("heading", { name: "My learning" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/my-learning");
    expect(state.loginBodies).toHaveLength(2);
  });

  it("returns to the wanted page even when it is not the role's home page", async () => {
    authApi(null);
    server.use(http.get("/api/instructor/courses/c-9", () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "Course not found" } }, { status: 404 })));
    const user = userEvent.setup();
    const { router } = renderApp("/teach/courses/c-9");

    await screen.findByRole("heading", { name: "Log in" });
    await user.type(screen.getByLabelText("Email"), "ivy@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-password");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText("Course not found")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/teach/courses/c-9");
  });

  it("ignores a next parameter that points to another site", async () => {
    authApi(null);
    const user = userEvent.setup();
    const { router } = renderApp(`/login?next=${encodeURIComponent("//evil.example/steal")}`);

    await screen.findByRole("heading", { name: "Log in" });
    await user.type(screen.getByLabelText("Email"), "sam@example.test");
    await user.type(screen.getByLabelText("Password"), "correct-password");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/my-learning"));
  });

  it("registers an instructor and lands on the instructor area", async () => {
    const state = authApi(null);
    const user = userEvent.setup();
    const { router } = renderApp("/register");

    await screen.findByRole("heading", { name: "Create an account" });
    await user.click(screen.getByText("Teach"));
    await user.type(screen.getByLabelText("Name"), "Ivy Instructor");
    await user.type(screen.getByLabelText("Email"), "taken@example.test");
    await user.type(screen.getByLabelText("Password"), "long-enough-password");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("An account with this email already exists")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Email"));
    await user.type(screen.getByLabelText("Email"), "ivy@example.test");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("heading", { name: "My courses" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/teach");
    expect(state.registerBodies.at(-1)).toEqual({ name: "Ivy Instructor", email: "ivy@example.test", password: "long-enough-password", role: "INSTRUCTOR" });
  });

  it("validates the register form before calling the API", async () => {
    const state = authApi(null);
    const user = userEvent.setup();
    renderApp("/register");

    await screen.findByRole("heading", { name: "Create an account" });
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("Enter your name")).toBeInTheDocument();
    expect(screen.getByText("Password must be at least 8 characters")).toBeInTheDocument();
    expect(state.registerBodies).toHaveLength(0);
  });

  it("keeps a student out of admin pages", async () => {
    authApi(makeUser("STUDENT"));
    const { router } = renderApp("/admin/review");
    await waitFor(() => expect(router.state.location.pathname).toBe("/my-learning"));
  });

  it("logs out and returns to the catalog", async () => {
    const state = authApi(makeUser("STUDENT"));
    const user = userEvent.setup();
    const { router } = renderApp("/my-learning");

    await screen.findByRole("heading", { name: "My learning" });
    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(await screen.findByRole("heading", { name: "Course catalog" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/");
    expect(await screen.findByRole("link", { name: "Log in" })).toBeInTheDocument();
    expect(state.user).toBeNull();
  });
});
