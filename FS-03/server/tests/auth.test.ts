import request from "supertest";
import { describe, expect, it } from "vitest";
import { AUTH_COOKIE } from "../src/auth/tokens.js";
import { app, createAdmin, PASSWORD, registerUser, unique } from "./helpers.js";

describe("auth", () => {
  it("registers a student by default and sets an httpOnly session cookie", async () => {
    const email = `s.${unique()}@example.test`;
    const res = await request(app).post("/api/auth/register").send({ email, name: "Sam", password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email, role: "STUDENT" });
    expect(res.body.passwordHash).toBeUndefined();
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toContain(`${AUTH_COOKIE}=`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("registers an instructor when asked", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const me = await instructor.agent.get("/api/auth/me");
    expect(me.body.role).toBe("INSTRUCTOR");
  });

  it("refuses to register an admin", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: `a.${unique()}@example.test`, name: "Eve", password: PASSWORD, role: "ADMIN" });
    expect(res.status).toBe(400);
  });

  it("rejects a duplicate email", async () => {
    const user = await registerUser();
    const res = await request(app).post("/api/auth/register").send({ email: user.email, name: "X", password: PASSWORD });
    expect(res.status).toBe(409);
  });

  it("logs in, reports the session and logs out", async () => {
    const admin = await createAdmin();
    const session = await admin.agent.get("/api/auth/session");
    expect(session.body.user).toMatchObject({ id: admin.id, role: "ADMIN" });

    expect((await admin.agent.post("/api/auth/logout")).status).toBe(204);
    expect((await admin.agent.get("/api/auth/session")).body.user).toBeNull();
    expect((await admin.agent.get("/api/auth/me")).status).toBe(401);
  });

  it("rejects a wrong password", async () => {
    const user = await registerUser();
    const res = await request(app).post("/api/auth/login").send({ email: user.email, password: "wrong-password" });
    expect(res.status).toBe(401);
  });
});
