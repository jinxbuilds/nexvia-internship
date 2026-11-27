import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { startDownload } from "../lib/download";
import { server } from "./server";
import { apiError, makeUser, renderApp, signedInAs } from "./utils";

vi.mock("../lib/download", () => ({ startDownload: vi.fn() }));
beforeEach(() => vi.mocked(startDownload).mockReset());

const CODE = "FS3-ABCD-EFGH-JKMN";

const enrollment = (certificate: unknown) => ({
  data: [
    {
      id: "e-1",
      createdAt: "2026-11-01T10:00:00.000Z",
      certificate,
      course: {
        id: "c-1",
        slug: "intro",
        title: "Intro to TypeScript",
        subtitle: null,
        category: "Programming",
        level: "BEGINNER",
        instructor: { id: "i-1", name: "Ivy Instructor" },
      },
      progress: { completedLessons: 3, totalLessons: 3, percent: 100 },
      resumeLessonId: "l-1",
    },
  ],
});

const verified = { valid: true, code: CODE, studentName: "Priya Sharma", courseTitle: "Intro to TypeScript", instructorName: "Ivy Instructor", issuedAt: "2026-11-27T10:00:00.000Z" };

describe("my learning: certificate", () => {
  it("downloads the PDF through the link the server hands out", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(
      http.get("/api/learn/enrollments", () => HttpResponse.json(enrollment({ id: "cert-1", code: CODE, issuedAt: "2026-11-27T10:00:00.000Z", ready: true }))),
      http.get("/api/certificates/cert-1/download", () =>
        HttpResponse.json({ url: "https://bucket.s3.example/certificates/cert-1.pdf?X-Amz-Expires=300", expiresAt: "2026-11-27T10:05:00.000Z", fileName: `certificate-${CODE}.pdf` }),
      ),
    );
    const user = userEvent.setup();
    renderApp("/my-learning");

    await user.click(await screen.findByRole("button", { name: "Download certificate (PDF)" }));
    await waitFor(() => expect(startDownload).toHaveBeenCalledWith("https://bucket.s3.example/certificates/cert-1.pdf?X-Amz-Expires=300"));
    expect(screen.getByRole("link", { name: "Verification page" })).toHaveAttribute("href", `/verify/${CODE}`);
  });

  it("disables the button while the PDF is still being generated", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(http.get("/api/learn/enrollments", () => HttpResponse.json(enrollment({ id: "cert-1", code: CODE, issuedAt: "2026-11-27T10:00:00.000Z", ready: false }))));
    renderApp("/my-learning");
    expect(await screen.findByRole("button", { name: "Download certificate (PDF)" })).toBeDisabled();
    expect(screen.getByText(/being prepared/)).toBeInTheDocument();
  });

  it("offers nothing before the course is finished", async () => {
    signedInAs(makeUser("STUDENT"));
    server.use(http.get("/api/learn/enrollments", () => HttpResponse.json(enrollment(null))));
    renderApp("/my-learning");
    await screen.findByText("Intro to TypeScript");
    expect(screen.queryByRole("button", { name: /certificate/i })).not.toBeInTheDocument();
  });
});

describe("public verification page", () => {
  it("confirms a real code without needing a login", async () => {
    signedInAs(null);
    server.use(http.get(`/api/certificates/verify/${CODE}`, () => HttpResponse.json(verified)));
    renderApp(`/verify/${CODE}`);

    expect(await screen.findByText("This certificate is authentic.")).toBeInTheDocument();
    expect(screen.getByText("Priya Sharma")).toBeInTheDocument();
    expect(screen.getByText("Intro to TypeScript")).toBeInTheDocument();
    expect(screen.getByText("27 Nov 2026")).toBeInTheDocument();
  });

  it("says plainly when the code matches nothing", async () => {
    signedInAs(null);
    server.use(http.get("/api/certificates/verify/FS3-NOPE", () => HttpResponse.json(apiError("NOT_FOUND", "Certificate not found"), { status: 404 })));
    renderApp("/verify/FS3-NOPE");
    expect(await screen.findByRole("alert")).toHaveTextContent("No certificate matches the code FS3-NOPE");
    expect(screen.queryByText("This certificate is authentic.")).not.toBeInTheDocument();
  });

  it("lets someone type a code on /verify", async () => {
    signedInAs(null);
    server.use(http.get(`/api/certificates/verify/${CODE}`, () => HttpResponse.json(verified)));
    const user = userEvent.setup();
    const { router } = renderApp("/verify");
    await user.type(await screen.findByLabelText("Verification code"), CODE);
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/verify/${CODE}`));
    expect(await screen.findByText("This certificate is authentic.")).toBeInTheDocument();
  });
});
