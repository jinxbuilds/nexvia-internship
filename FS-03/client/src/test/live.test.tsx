import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventEmitter } from "node:events";
import { DisconnectReason, RoomEvent } from "livekit-client";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveJoin, LiveSession } from "../api/types";
import { server } from "./server";
import { apiError, courseDetail, makeUser, renderApp, signedInAs } from "./utils";

// jsdom has no WebRTC: the room component is replaced by a stand-in that records its props and lets a
// test trigger a disconnect. The grants themselves are verified on the server by decoding the token.
const room = vi.hoisted(() => ({ fake: null as unknown as { remoteParticipants: Map<string, unknown>; on: (...a: unknown[]) => void; off: (...a: unknown[]) => void; emit: (...a: unknown[]) => void }, props: null as null | { serverUrl: string; token: string; audio: boolean; video: boolean; onDisconnected: (reason?: unknown) => void } }));
vi.mock("@livekit/components-react", () => ({
  LiveKitRoom: (props: NonNullable<typeof room.props> & { children: React.ReactNode }) => {
    room.props = props;
    return <div data-testid="room">{props.children}</div>;
  },
  VideoConference: () => <div>video grid and chat</div>,
  useRoomContext: () => room.fake,
}));
vi.mock("@livekit/components-styles", () => ({}));
beforeEach(() => {
  room.props = null;
  // Stand-in for the LiveKit Room: the remote participants and the events ClassPresence listens to.
  const emitter = new EventEmitter();
  room.fake = Object.assign(emitter, { remoteParticipants: new Map<string, unknown>() }) as unknown as typeof room.fake;
});

const SESSION = "11111111-1111-4111-8111-111111111111";
const joinBody = (role: LiveJoin["role"]): LiveJoin => ({ token: `jwt-for-${role}`, url: "wss://live.example.test", role, title: "Q&A session", courseId: "c-1" });
const session = (overrides: Partial<LiveSession> = {}): LiveSession => ({
  id: SESSION,
  title: "Q&A session",
  scheduledAt: "2026-12-01T10:00:00.000Z",
  status: "LIVE",
  startedAt: "2026-12-01T10:00:00.000Z",
  endedAt: null,
  courseId: "c-1",
  course: { id: "c-1", slug: "intro-to-typescript", title: "Intro to TypeScript" },
  ...overrides,
});

describe("live room: joining", () => {
  it("connects a student with the server's token, without camera or microphone", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(joinBody("STUDENT"))));
    renderApp(`/live/${SESSION}`);

    expect(await screen.findByText("video grid and chat")).toBeInTheDocument();
    expect(room.props).toMatchObject({ serverUrl: "wss://live.example.test", token: "jwt-for-STUDENT", audio: false, video: false });
    expect(screen.queryByRole("button", { name: "End class for everyone" })).not.toBeInTheDocument();
  });

  it("connects the instructor with camera and microphone and an end button", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    server.use(http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(joinBody("INSTRUCTOR"))));
    renderApp(`/live/${SESSION}`);

    expect(await screen.findByText("video grid and chat")).toBeInTheDocument();
    expect(room.props).toMatchObject({ token: "jwt-for-INSTRUCTOR", audio: true, video: true });
    expect(screen.getByRole("button", { name: "End class for everyone" })).toBeInTheDocument();
  });

  it("explains that the class has not started, and never mounts the room", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(
      http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(apiError("SESSION_NOT_LIVE", "This live class has not started yet"), { status: 403 })),
    );
    renderApp(`/live/${SESSION}`);

    expect(await screen.findByRole("heading", { name: "This live class has not started yet" })).toBeInTheDocument();
    expect(screen.queryByTestId("room")).not.toBeInTheDocument();
  });

  it("tells someone outside the class that they cannot join", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(apiError("NOT_IN_CLASS", "You are not part of this live class"), { status: 403 })));
    renderApp(`/live/${SESSION}`);

    expect(await screen.findByRole("heading", { name: "You cannot join this class" })).toBeInTheDocument();
    expect(screen.queryByTestId("room")).not.toBeInTheDocument();
  });

  it("keeps admins out of the room page", async () => {
    signedInAs(makeUser("ADMIN"));
    renderApp(`/live/${SESSION}`);
    await waitFor(() => expect(screen.queryByTestId("room")).not.toBeInTheDocument());
    expect(room.props).toBeNull();
  });
});

describe("live room: who is in the class (instructor)", () => {
  const participant = (identity: string, name: string) => ({ identity, name });

  it("lists attendees and announces who joins and who leaves", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    server.use(http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(joinBody("INSTRUCTOR"))));
    renderApp(`/live/${SESSION}`);
    expect(await screen.findByText("No students in the class yet.")).toBeInTheDocument();

    const priya = participant("s-1", "Priya Sharma");
    room.fake.remoteParticipants.set("s-1", priya);
    act(() => room.fake.emit(RoomEvent.ParticipantConnected, priya));
    expect(await screen.findByText("Priya Sharma joined the class")).toBeInTheDocument();
    expect(screen.getByTestId("attendees")).toHaveTextContent("In class (1): Priya Sharma");

    room.fake.remoteParticipants.delete("s-1");
    act(() => room.fake.emit(RoomEvent.ParticipantDisconnected, priya));
    expect(await screen.findByText("Priya Sharma left the class")).toBeInTheDocument();
    expect(screen.getByText("No students in the class yet.")).toBeInTheDocument();
  });

  it("does not show the attendee list to students", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(joinBody("STUDENT"))));
    renderApp(`/live/${SESSION}`);
    await screen.findByText("video grid and chat");
    expect(screen.queryByTestId("attendees")).not.toBeInTheDocument();
  });
});

describe("live room: leaving", () => {
  async function joined() {
    signedInAs(makeUser("STUDENT"));
    let tokens = 0;
    server.use(
      http.post(`/api/live-sessions/${SESSION}/token`, () => {
        tokens += 1;
        return HttpResponse.json(joinBody("STUDENT"));
      }),
    );
    renderApp(`/live/${SESSION}`);
    await screen.findByText("video grid and chat");
    return () => tokens;
  }

  it("shows a clean ended state when the instructor ends the class (room deleted)", async () => {
    await joined();
    room.props!.onDisconnected(DisconnectReason.ROOM_DELETED);
    expect(await screen.findByRole("heading", { name: "This live class has ended" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rejoin" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("room")).not.toBeInTheDocument();
  });

  it("offers to rejoin after leaving, fetching a fresh token", async () => {
    const tokens = await joined();
    room.props!.onDisconnected(DisconnectReason.CLIENT_INITIATED);
    expect(await screen.findByRole("heading", { name: "You left the class" })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "Rejoin" }));
    expect(await screen.findByText("video grid and chat")).toBeInTheDocument();
    expect(tokens()).toBe(2);
  });

  it("reports a lost connection as such", async () => {
    await joined();
    room.props!.onDisconnected(DisconnectReason.SERVER_SHUTDOWN);
    expect(await screen.findByRole("heading", { name: "You were disconnected" })).toBeInTheDocument();
  });

  it("lets the instructor end the class from the room", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    let ended = 0;
    server.use(
      http.post(`/api/live-sessions/${SESSION}/token`, () => HttpResponse.json(joinBody("INSTRUCTOR"))),
      http.post(`/api/instructor/live-sessions/${SESSION}/end`, () => {
        ended += 1;
        return HttpResponse.json(session({ status: "ENDED" }));
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderApp(`/live/${SESSION}`);

    await userEvent.setup().click(await screen.findByRole("button", { name: "End class for everyone" }));
    expect(await screen.findByRole("heading", { name: "This live class has ended" })).toBeInTheDocument();
    expect(ended).toBe(1);
  });
});

describe("where students see live classes", () => {
  it("shows a Join button on the course page only while the class is live", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(
      http.get("/api/courses/intro-to-typescript", () => HttpResponse.json(courseDetail({ viewer: { enrolled: true, isInstructor: false } }))),
      http.get("/api/learn/courses/c-1/live-sessions", () =>
        HttpResponse.json({ data: [session(), session({ id: "22222222-2222-4222-8222-222222222222", title: "Next week", status: "SCHEDULED", startedAt: null })] }),
      ),
    );
    renderApp("/courses/intro-to-typescript");

    const join = await screen.findByRole("link", { name: "Join live class" });
    expect(join).toHaveAttribute("href", `/live/${SESSION}`);
    expect(screen.getAllByRole("link", { name: "Join live class" })).toHaveLength(1);
    expect(screen.getByText("Next week")).toBeInTheDocument();
    expect(screen.getByText("Scheduled")).toBeInTheDocument();
  });

  it("lists upcoming and live classes on the dashboard", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(
      http.get("/api/learn/enrollments", () => HttpResponse.json({ data: [] })),
      http.get("/api/learn/live-sessions", () => HttpResponse.json({ data: [session()] })),
    );
    renderApp("/my-learning");

    expect(await screen.findByRole("link", { name: "Join live class" })).toHaveAttribute("href", `/live/${SESSION}`);
    expect(screen.getByText(/Intro to TypeScript · Live now/)).toBeInTheDocument();
  });

  it("shows nothing on the course page when there are no live classes", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(
      http.get("/api/courses/intro-to-typescript", () => HttpResponse.json(courseDetail({ viewer: { enrolled: true, isInstructor: false } }))),
      http.get("/api/learn/courses/c-1/live-sessions", () => HttpResponse.json({ data: [] })),
    );
    renderApp("/courses/intro-to-typescript");
    await screen.findByText("Curriculum");
    await waitFor(() => expect(screen.queryByText("Live classes")).not.toBeInTheDocument());
  });
});

describe("instructor: live classes panel", () => {
  const tree = (status: string) => ({ id: "c-1", slug: "intro", title: "Intro to TypeScript", status, sections: [], _count: { enrollments: 1 }, rejectionReason: null, reviewedAt: null });

  it("schedules a class, starts it, and ends it", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    let sessions: LiveSession[] = [];
    const posted: unknown[] = [];
    server.use(
      http.get("/api/instructor/courses/c-1", () => HttpResponse.json(tree("PUBLISHED"))),
      http.get("/api/instructor/courses/c-1/live-sessions", () => HttpResponse.json({ data: sessions })),
      http.post("/api/instructor/courses/c-1/live-sessions", async ({ request }) => {
        const body = (await request.json()) as { title: string; scheduledAt: string };
        posted.push(body);
        sessions = [session({ status: "SCHEDULED", title: body.title, startedAt: null })];
        return HttpResponse.json(sessions[0], { status: 201 });
      }),
      http.post(`/api/instructor/live-sessions/${SESSION}/start`, () => {
        sessions = [session()];
        return HttpResponse.json(sessions[0]);
      }),
      http.post(`/api/instructor/live-sessions/${SESSION}/end`, () => {
        sessions = [session({ status: "ENDED" })];
        return HttpResponse.json(sessions[0]);
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderApp("/teach/courses/c-1");

    await user.click(await screen.findByRole("tab", { name: "Live classes" }));
    await user.type(await screen.findByLabelText("Class title"), "Office hours");
    await user.type(screen.getByLabelText("Date and time"), "2026-12-05T16:30");
    await user.click(screen.getByRole("button", { name: "Schedule" }));

    expect(await screen.findByText("Office hours")).toBeInTheDocument();
    expect(posted).toEqual([{ title: "Office hours", scheduledAt: new Date("2026-12-05T16:30").toISOString() }]);

    await user.click(screen.getByRole("button", { name: "Start class" }));
    expect(await screen.findByRole("link", { name: "Join live class" })).toHaveAttribute("href", `/live/${SESSION}`);

    await user.click(screen.getByRole("button", { name: "End class" }));
    expect(await screen.findByText("Ended")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Join live class" })).not.toBeInTheDocument();
  });

  it("explains that an unpublished course cannot have live classes", async () => {
    signedInAs(makeUser("INSTRUCTOR"));
    server.use(http.get("/api/instructor/courses/c-1", () => HttpResponse.json(tree("DRAFT"))));
    const user = userEvent.setup();
    renderApp("/teach/courses/c-1");
    await user.click(await screen.findByRole("tab", { name: "Live classes" }));
    expect(await screen.findByText(/once the course is published/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Class title")).not.toBeInTheDocument();
  });
});
