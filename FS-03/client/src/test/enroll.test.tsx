import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { CourseDetail, User } from "../api/types";
import { server } from "./server";
import { courseDetail, makeUser, renderApp, signedInAs } from "./utils";

const SLUG = "intro-to-typescript";

function setup(user: User | null, course: CourseDetail) {
  signedInAs(user);
  const calls = { enroll: 0 };
  server.use(
    http.get(`/api/courses/${SLUG}`, () => HttpResponse.json(course)),
    http.post(`/api/courses/${course.id}/enroll`, () => {
      calls.enroll += 1;
      return HttpResponse.json({ id: "e-1" }, { status: 201 });
    }),
    // Where a successful enrollment leads.
    http.get(`/api/learn/courses/${course.id}`, () =>
      HttpResponse.json({ id: course.id, slug: SLUG, title: course.title, status: "PUBLISHED", instructor: course.instructor, viewer: "ENROLLED", sections: [], progress: null }),
    ),
  );
  return calls;
}

describe("enroll button", () => {
  it("asks a guest to log in and links back to the course", async () => {
    setup(null, courseDetail());
    renderApp(`/courses/${SLUG}`);

    const link = await screen.findByRole("link", { name: "Log in to enroll" });
    expect(link).toHaveAttribute("href", `/login?next=${encodeURIComponent(`/courses/${SLUG}`)}`);
  });

  it("enrolls a student in a free course and opens the player", async () => {
    const calls = setup(makeUser("STUDENT"), courseDetail({ viewer: { enrolled: false, isInstructor: false } }));
    const user = userEvent.setup();
    const { router } = renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Enroll for free" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/learn/c-1"));
    expect(calls.enroll).toBe(1);
  });

  it("shows the API error when enrolling fails", async () => {
    setup(makeUser("STUDENT"), courseDetail({ viewer: { enrolled: false, isInstructor: false } }));
    server.use(http.post("/api/courses/c-1/enroll", () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "Course not found" } }, { status: 404 })));
    const user = userEvent.setup();
    renderApp(`/courses/${SLUG}`);

    await user.click(await screen.findByRole("button", { name: "Enroll for free" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Course not found");
  });

  it("offers an enrolled student the way back into the course", async () => {
    setup(makeUser("STUDENT"), courseDetail({ viewer: { enrolled: true, isInstructor: false } }));
    renderApp(`/courses/${SLUG}`);

    expect(await screen.findByRole("link", { name: "Go to course" })).toHaveAttribute("href", "/learn/c-1");
    expect(screen.queryByRole("button", { name: /enroll/i })).not.toBeInTheDocument();
  });

  it("does not let a student buy a paid course and never calls enroll", async () => {
    const calls = setup(makeUser("STUDENT"), courseDetail({ priceCents: 4900, viewer: { enrolled: false, isInstructor: false } }));
    const user = userEvent.setup();
    renderApp(`/courses/${SLUG}`);

    const button = await screen.findByRole("button", { name: "Enroll" });
    expect(button).toBeDisabled();
    expect(screen.getByText("Paid enrollment is available in a later release.")).toBeInTheDocument();
    expect(screen.getAllByText("$49.00").length).toBeGreaterThan(0);
    await user.click(button);
    expect(calls.enroll).toBe(0);
  });

  it("shows the course's own instructor an edit link instead", async () => {
    setup(makeUser("INSTRUCTOR"), courseDetail({ viewer: { enrolled: false, isInstructor: true } }));
    renderApp(`/courses/${SLUG}`);
    expect(await screen.findByRole("link", { name: "Edit your course" })).toHaveAttribute("href", "/teach/courses/c-1");
  });

  it("explains that admins cannot enroll", async () => {
    setup(makeUser("ADMIN"), courseDetail({ viewer: { enrolled: false, isInstructor: false } }));
    renderApp(`/courses/${SLUG}`);
    expect(await screen.findByText("Only student accounts can enroll in courses.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /enroll/i })).not.toBeInTheDocument();
  });
});
