import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { app, PASSWORD, registerUser } from "./helpers.js";

const sessionCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("fs04_session="));

describe("auth", () => {
  it("registers a user, hashes the password and sets an httpOnly session cookie", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "  Ada@Example.TEST ", name: "Ada", password: PASSWORD });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: "ada@example.test", name: "Ada" });
    expect(res.body.passwordHash).toBeUndefined();

    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const stored = await prisma.user.findUniqueOrThrow({ where: { email: "ada@example.test" } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it("rejects duplicate emails and invalid input", async () => {
    const user = await registerUser("Dup");
    const dup = await request(app).post("/api/auth/register").send({ email: user.email, name: "x", password: PASSWORD });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("EMAIL_TAKEN");

    const weak = await request(app).post("/api/auth/register").send({ email: "w@example.test", name: "w", password: "short" });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe("VALIDATION_ERROR");

    const badEmail = await request(app).post("/api/auth/register").send({ email: "nope", name: "w", password: PASSWORD });
    expect(badEmail.status).toBe(400);
  });

  it("logs in with correct credentials only", async () => {
    const user = await registerUser("Login");

    const ok = await request(app).post("/api/auth/login").send({ email: user.email.toUpperCase(), password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(sessionCookie(ok)).toBeDefined();

    const wrong = await request(app).post("/api/auth/login").send({ email: user.email, password: "wrong-password" });
    expect(wrong.status).toBe(401);

    const unknown = await request(app).post("/api/auth/login").send({ email: "ghost@example.test", password: PASSWORD });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it("returns the current user with their workspaces from /me", async () => {
    const user = await registerUser("Me");
    await user.agent.post("/api/workspaces").send({ name: "Me Workspace" });

    const me = await user.agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: user.id, email: user.email });
    expect(me.body.workspaces).toEqual([expect.objectContaining({ name: "Me Workspace", role: "OWNER" })]);
  });

  it("reports the session state from /session without a 401", async () => {
    const anonymous = await request(app).get("/api/auth/session");
    expect(anonymous.status).toBe(200);
    expect(anonymous.body).toEqual({ user: null });
    expect(anonymous.headers["cache-control"]).toBe("no-store");

    const forged = await request(app).get("/api/auth/session").set("Cookie", "fs04_session=not-a-jwt");
    expect(forged.status).toBe(200);
    expect(forged.body).toEqual({ user: null });

    const user = await registerUser("Session");
    await user.agent.post("/api/workspaces").send({ name: "Session Workspace" });
    const signedIn = await user.agent.get("/api/auth/session");
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user).toMatchObject({ id: user.id, email: user.email });
    expect(signedIn.body.user.workspaces).toEqual([expect.objectContaining({ name: "Session Workspace", role: "OWNER" })]);

    await user.agent.post("/api/auth/logout");
    expect((await user.agent.get("/api/auth/session")).body).toEqual({ user: null });
  });

  it("rejects requests without a valid session", async () => {
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    const forged = await request(app).get("/api/auth/me").set("Cookie", "fs04_session=not-a-jwt");
    expect(forged.status).toBe(401);
    expect((await request(app).get("/api/workspaces")).status).toBe(401);
  });

  it("rejects a token whose user no longer exists", async () => {
    const user = await registerUser("Gone");
    await prisma.user.delete({ where: { id: user.id } });
    expect((await user.agent.get("/api/auth/me")).status).toBe(401);
  });

  it("logs out by clearing the cookie", async () => {
    const user = await registerUser("Logout");
    const out = await user.agent.post("/api/auth/logout");
    expect(out.status).toBe(204);
    expect(sessionCookie(out)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await user.agent.get("/api/auth/me")).status).toBe(401);
  });

  it("rate-limits login attempts", async () => {
    const limited = createApp({ authRateLimit: { windowMs: 60_000, limit: 3 } });
    const attempt = () => request(limited).post("/api/auth/login").send({ email: "x@example.test", password: "whatever" });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });

  it("rate-limits per client behind two proxies (Vercel edge + container ingress)", async () => {
    const behindTwo = createApp({ trustProxyHops: 2, authRateLimit: { windowMs: 60_000, limit: 2 } });
    // The ingress appends the Vercel edge address after the client address Vercel forwarded.
    const attempt = (client: string) =>
      request(behindTwo)
        .post("/api/auth/login")
        .set("X-Forwarded-For", `${client}, 203.0.113.50`)
        .send({ email: "x@example.test", password: "whatever" });

    for (let i = 0; i < 2; i++) expect((await attempt("198.51.100.1")).status).toBe(401);
    expect((await attempt("198.51.100.1")).status).toBe(429);
    // A different browser behind the same edge node keeps its own budget.
    expect((await attempt("198.51.100.2")).status).toBe(401);
  });

  it("with only one trusted hop, clients behind the same edge node share a budget", async () => {
    const behindOne = createApp({ trustProxyHops: 1, authRateLimit: { windowMs: 60_000, limit: 2 } });
    const attempt = (client: string) =>
      request(behindOne)
        .post("/api/auth/login")
        .set("X-Forwarded-For", `${client}, 203.0.113.50`)
        .send({ email: "x@example.test", password: "whatever" });

    for (let i = 0; i < 2; i++) expect((await attempt("198.51.100.1")).status).toBe(401);
    expect((await attempt("198.51.100.2")).status).toBe(429);
  });
});
