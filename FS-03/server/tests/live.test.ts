import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { ServerError } from "livekit-server-sdk";
import { isRoomNotFound, setRoomControl } from "../src/modules/live/livekit.js";
import { app, createAdmin, enroll, publishedCourse, registerUser, type TestUser } from "./helpers.js";

type Published = Awaited<ReturnType<typeof publishedCourse>>;

const deletedRooms: string[] = [];
let deleteFails = false;
beforeEach(() => {
  deletedRooms.length = 0;
  deleteFails = false;
  setRoomControl({
    async deleteRoom(roomName) {
      if (deleteFails) throw new Error("LiveKit unreachable");
      deletedRooms.push(roomName);
    },
  });
});

const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();

async function schedule(c: Published, title = "Q&A session") {
  const res = await c.instructor.agent.post(`/api/instructor/courses/${c.course.id}/live-sessions`).send({ title, scheduledAt: inAnHour() });
  expect(res.status).toBe(201);
  return res.body as { id: string; status: string; title: string };
}

async function liveSession(c: Published) {
  const session = await schedule(c);
  expect((await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/start`)).status).toBe(200);
  return session;
}

const tokenFor = (user: TestUser, sessionId: string) => user.agent.post(`/api/live-sessions/${sessionId}/token`);

interface LiveKitClaims {
  sub: string;
  name: string;
  iss: string;
  exp: number;
  nbf: number;
  video: Record<string, unknown>;
}
const decode = (token: string) => jwt.verify(token, env.LIVEKIT_API_SECRET!) as LiveKitClaims;

describe("scheduling and state transitions", () => {
  it("lets the owning instructor schedule, start and end a session, deleting the room on end", async () => {
    const c = await publishedCourse();
    const session = await schedule(c);
    expect(session).toMatchObject({ status: "SCHEDULED", title: "Q&A session" });
    const row = await prisma.liveSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(row.roomName).toBe(`fs03-live-${session.id}`);

    const started = await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/start`);
    expect(started.body).toMatchObject({ status: "LIVE" });
    expect(started.body.startedAt).toBeTruthy();

    const ended = await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/end`);
    expect(ended.status).toBe(200);
    expect(ended.body).toMatchObject({ status: "ENDED" });
    expect(deletedRooms).toEqual([row.roomName]);

    const list = await c.instructor.agent.get(`/api/instructor/courses/${c.course.id}/live-sessions`);
    expect(list.body.data.map((s: { status: string }) => s.status)).toEqual(["ENDED"]);
  });

  it("rejects illegal transitions with 409", async () => {
    const c = await publishedCourse();
    const session = await schedule(c);
    const post = (action: string) => c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/${action}`);

    expect((await post("end")).status).toBe(409); // not live yet
    expect((await post("start")).status).toBe(200);
    expect((await post("start")).status).toBe(409); // already live
    expect((await c.instructor.agent.delete(`/api/instructor/live-sessions/${session.id}`)).status).toBe(409);
    expect((await post("end")).status).toBe(200);
    expect((await post("end")).status).toBe(409); // already ended
    expect((await post("start")).status).toBe(409); // ended is final
  });

  it("keeps the session LIVE when the room cannot be deleted, so ending can be retried", async () => {
    const c = await publishedCourse();
    const session = await liveSession(c);
    deleteFails = true;
    const failed = await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/end`);
    expect(failed.status).toBe(502);
    expect((await prisma.liveSession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe("LIVE");

    deleteFails = false;
    expect((await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/end`)).status).toBe(200);
  });

  it("cancels a scheduled session", async () => {
    const c = await publishedCourse();
    const session = await schedule(c);
    expect((await c.instructor.agent.delete(`/api/instructor/live-sessions/${session.id}`)).status).toBe(204);
    expect(await prisma.liveSession.count()).toBe(0);
  });

  it("validates the input and needs a published course", async () => {
    const c = await publishedCourse();
    const bad = await c.instructor.agent.post(`/api/instructor/courses/${c.course.id}/live-sessions`).send({ title: " ", scheduledAt: "tomorrow" });
    expect(bad.status).toBe(400);

    const other = await registerUser("INSTRUCTOR");
    const draft = await other.agent.post("/api/instructor/courses").send({ title: "Draft course", description: "d", category: "Programming" });
    const res = await other.agent.post(`/api/instructor/courses/${draft.body.id}/live-sessions`).send({ title: "Too early", scheduledAt: inAnHour() });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("COURSE_NOT_PUBLISHED");
  });

  it("hides other instructors' sessions (404) and keeps students out of the management routes (403)", async () => {
    const c = await publishedCourse();
    const session = await schedule(c);
    const intruder = await registerUser("INSTRUCTOR");
    const student = await registerUser("STUDENT");

    expect((await intruder.agent.post(`/api/instructor/courses/${c.course.id}/live-sessions`).send({ title: "x", scheduledAt: inAnHour() })).status).toBe(404);
    expect((await intruder.agent.get(`/api/instructor/courses/${c.course.id}/live-sessions`)).status).toBe(404);
    for (const action of ["start", "end"]) {
      expect((await intruder.agent.post(`/api/instructor/live-sessions/${session.id}/${action}`)).status).toBe(404);
    }
    expect((await intruder.agent.delete(`/api/instructor/live-sessions/${session.id}`)).status).toBe(404);
    expect((await student.agent.post(`/api/instructor/live-sessions/${session.id}/start`)).status).toBe(403);
    expect((await prisma.liveSession.findUniqueOrThrow({ where: { id: session.id } })).status).toBe("SCHEDULED");
  });
});

describe("visibility to students", () => {
  it("lists upcoming and live sessions for enrolled students only, never ended ones", async () => {
    const c = await publishedCourse();
    const student = await registerUser("STUDENT");
    const outsider = await registerUser("STUDENT");
    await enroll(student, c.course.id);

    const upcoming = await schedule(c, "Upcoming");
    const live = await liveSession(c);
    const ended = await liveSession(c);
    await c.instructor.agent.post(`/api/instructor/live-sessions/${ended.id}/end`);

    const forCourse = await student.agent.get(`/api/learn/courses/${c.course.id}/live-sessions`);
    expect(forCourse.status).toBe(200);
    expect(forCourse.body.data.map((s: { id: string }) => s.id).sort()).toEqual([upcoming.id, live.id].sort());
    expect(JSON.stringify(forCourse.body)).not.toContain("roomName");

    const dashboard = await student.agent.get("/api/learn/live-sessions");
    expect(dashboard.body.data).toHaveLength(2);
    expect(dashboard.body.data[0].course).toMatchObject({ id: c.course.id });

    expect((await outsider.agent.get(`/api/learn/courses/${c.course.id}/live-sessions`)).status).toBe(403);
    expect((await outsider.agent.get("/api/learn/live-sessions")).body.data).toEqual([]);
  });
});

describe("join token", () => {
  it("gives the instructor publish, data and room-admin rights, with identity, name and a short TTL", async () => {
    const c = await publishedCourse();
    const session = await liveSession(c);
    const room = `fs03-live-${session.id}`;

    const res = await tokenFor(c.instructor, session.id);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toMatchObject({ url: env.LIVEKIT_URL, role: "INSTRUCTOR", title: "Q&A session" });

    const claims = decode(res.body.token);
    expect(claims.sub).toBe(c.instructor.id);
    expect(claims.name).toBe(c.instructor.name);
    expect(claims.iss).toBe(env.LIVEKIT_API_KEY);
    expect(claims.exp - claims.nbf).toBeLessThanOrEqual(env.LIVEKIT_TOKEN_TTL_SECONDS);
    expect(claims.video).toEqual({ roomJoin: true, room, canPublish: true, canPublishData: true, canSubscribe: true, roomAdmin: true });
  });

  it("gives an enrolled student subscribe and data only: no camera, microphone or admin rights", async () => {
    const c = await publishedCourse();
    const student = await registerUser("STUDENT", "Priya");
    await enroll(student, c.course.id);
    const session = await liveSession(c);

    const res = await tokenFor(student, session.id);
    expect(res.status).toBe(200);
    expect(res.body.role).toBe("STUDENT");

    const claims = decode(res.body.token);
    expect(claims.sub).toBe(student.id);
    expect(claims.name).toBe("Priya");
    expect(claims.video).toEqual({ roomJoin: true, room: `fs03-live-${session.id}`, canPublish: false, canPublishData: true, canSubscribe: true });
  });

  it("refuses everyone who is not part of the class with 403", async () => {
    const c = await publishedCourse();
    const session = await liveSession(c);
    const notEnrolled = await registerUser("STUDENT");
    const otherInstructor = await registerUser("INSTRUCTOR");
    const admin = await createAdmin();

    for (const user of [notEnrolled, otherInstructor, admin]) {
      const res = await tokenFor(user, session.id);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("NOT_IN_CLASS");
      expect(res.body.token).toBeUndefined();
    }
  });

  it("needs a login, and unknown sessions are 404", async () => {
    const c = await publishedCourse();
    const session = await liveSession(c);
    expect((await request(app).post(`/api/live-sessions/${session.id}/token`)).status).toBe(401);
    expect((await tokenFor(c.instructor, "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await tokenFor(c.instructor, "not-a-uuid")).status).toBe(404);
  });

  it("is refused before the session is LIVE and after it has ended, even for the instructor", async () => {
    const c = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, c.course.id);
    const session = await schedule(c);

    for (const user of [student, c.instructor]) {
      const early = await tokenFor(user, session.id);
      expect(early.status).toBe(403);
      expect(early.body.error.code).toBe("SESSION_NOT_LIVE");
    }

    await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/start`);
    expect((await tokenFor(student, session.id)).status).toBe(200);

    await c.instructor.agent.post(`/api/instructor/live-sessions/${session.id}/end`);
    for (const user of [student, c.instructor]) {
      const late = await tokenFor(user, session.id);
      expect(late.status).toBe(403);
      expect(late.body.error.message).toMatch(/ended/);
    }
  });
});

describe("LiveKit error mapping", () => {
  it("treats a missing room as already deleted, and nothing else", () => {
    expect(isRoomNotFound(new ServerError("not found", "room does not exist", 404, "not_found"))).toBe(true);
    expect(isRoomNotFound(new ServerError("not found", "no such room", 404))).toBe(true);
    expect(isRoomNotFound(new ServerError("unauthorized", "invalid token", 401))).toBe(false);
    expect(isRoomNotFound(new Error("network down"))).toBe(false);
  });
});
