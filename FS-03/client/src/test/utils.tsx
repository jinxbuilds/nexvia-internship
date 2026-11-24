import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { CourseDetail, LessonContent, Role, StudentQuiz, User } from "../api/types";
import { routes } from "../routes";
import { server } from "./server";

/** Renders the real app routes at `path` with a fresh query cache. */
export function renderApp(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, queryClient };
}

/** Error body in the server's format. */
export const apiError = (code: string, message: string) => ({ error: { code, message } });

const now = "2026-11-21T10:00:00.000Z";

export function makeUser(role: Role = "STUDENT", overrides: Partial<User> = {}): User {
  const names: Record<Role, string> = { STUDENT: "Sam Student", INSTRUCTOR: "Ivy Instructor", ADMIN: "Ada Admin" };
  return { id: `u-${role.toLowerCase()}`, email: `${role.toLowerCase()}@example.test`, name: names[role], role, createdAt: now, ...overrides };
}

/** Answers the session check with `user` (or signed out). */
export function signedInAs(user: User | null) {
  server.use(http.get("/api/auth/session", () => HttpResponse.json({ user })));
}

export function courseDetail(overrides: Partial<CourseDetail> = {}): CourseDetail {
  return {
    id: "c-1",
    slug: "intro-to-typescript",
    title: "Intro to TypeScript",
    subtitle: "Types for JavaScript developers",
    category: "Programming",
    level: "BEGINNER",
    priceCents: 0,
    currency: "usd",
    publishedAt: now,
    instructor: { id: "u-instructor", name: "Ivy Instructor" },
    _count: { enrollments: 3 },
    description: "Learn the type system step by step.",
    sections: [
      {
        id: "s-1",
        title: "Getting started",
        position: 1,
        lessons: [
          { id: "l-video", title: "Welcome", type: "VIDEO", position: 1, durationSeconds: 60 },
          { id: "l-quiz", title: "Check yourself", type: "QUIZ", position: 2, durationSeconds: null },
        ],
      },
    ],
    viewer: null,
    ...overrides,
  };
}

export function videoLesson(overrides: Partial<LessonContent> = {}): LessonContent {
  return {
    id: "l-video",
    title: "Welcome",
    type: "VIDEO",
    durationSeconds: 60,
    textContent: null,
    section: { id: "s-1", title: "Getting started" },
    course: { id: "c-1", slug: "intro-to-typescript", title: "Intro to TypeScript" },
    viewer: "ENROLLED",
    video: { status: "UPLOADED", mimeType: "video/mp4", hlsUrl: null, streamUrl: "/api/lessons/l-video/video", streamExpiresAt: null },
    quiz: null,
    progress: { completedAt: null, videoPositionSeconds: 0 },
    ...overrides,
  };
}

/** One question of each type, as the student endpoint returns them (no correct flags). */
export function studentQuiz(overrides: Partial<StudentQuiz> = {}): StudentQuiz {
  return {
    id: "q-1",
    lessonId: "l-quiz",
    passingScore: 60,
    bestAttempt: null,
    questions: [
      {
        id: "qq-single",
        type: "SINGLE",
        prompt: "Which keyword declares a constant?",
        position: 1,
        options: [
          { id: "o-let", text: "let", position: 1 },
          { id: "o-const", text: "const", position: 2 },
        ],
      },
      {
        id: "qq-multi",
        type: "MULTIPLE",
        prompt: "Which are primitive types?",
        position: 2,
        options: [
          { id: "o-string", text: "string", position: 1 },
          { id: "o-number", text: "number", position: 2 },
          { id: "o-array", text: "Array", position: 3 },
        ],
      },
      {
        id: "qq-tf",
        type: "TRUE_FALSE",
        prompt: "TypeScript types exist at runtime.",
        position: 3,
        options: [
          { id: "o-true", text: "True", position: 1 },
          { id: "o-false", text: "False", position: 2 },
        ],
      },
    ],
    ...overrides,
  };
}
