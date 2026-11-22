import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeLesson } from "../api/types";
import { VideoUpload } from "../instructor/VideoUpload";
import { server } from "./server";

/** Stands in for XMLHttpRequest so the test decides when progress and completion happen. */
class FakeXhr {
  static last: FakeXhr | null = null;
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: unknown = null;
  status = 0;
  responseText = "";
  withCredentials = false;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.body = body;
  }
  abort() {
    this.onabort?.();
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

const lesson: TreeLesson = { id: "l-video", title: "Welcome", type: "VIDEO", position: 1, textContent: null, durationSeconds: null, video: null, quiz: null };

describe("video upload", () => {
  beforeEach(() => {
    FakeXhr.last = null;
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    // jsdom cannot read media metadata: the duration probe reports an unreadable file.
    URL.createObjectURL = vi.fn(() => "blob:local-file");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
      setTimeout(() => this.onerror?.(new Event("error")));
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("registers the upload, sends the bytes with progress and reports success", async () => {
    const registered: unknown[] = [];
    server.use(
      http.post("/api/instructor/lessons/l-video/video", async ({ request }) => {
        registered.push(await request.json());
        return HttpResponse.json(
          {
            asset: { id: "a-1", status: "AWAITING_UPLOAD", mimeType: "video/mp4", sizeBytes: 2048, originalName: "clip.mp4", uploadedAt: null },
            upload: { method: "PUT", url: "/api/instructor/videos/a-1/content", headers: { "Content-Type": "video/mp4" }, completeUrl: null },
          },
          { status: 201 },
        );
      }),
    );
    const onUploaded = vi.fn(async () => undefined);
    const user = userEvent.setup();
    render(<VideoUpload lesson={lesson} locked={false} onUploaded={onUploaded} />);

    const file = new File([new Uint8Array(2048)], "clip.mp4", { type: "video/mp4" });
    await user.upload(screen.getByLabelText("Video file"), file);

    await waitFor(() => expect(FakeXhr.last?.body).toBe(file));
    const xhr = FakeXhr.last!;
    expect(registered).toEqual([{ fileName: "clip.mp4", mimeType: "video/mp4", sizeBytes: 2048 }]);
    expect(xhr.method).toBe("PUT");
    expect(xhr.url).toBe("/api/instructor/videos/a-1/content");
    expect(xhr.headers).toEqual({ "Content-Type": "video/mp4" });
    expect(xhr.withCredentials).toBe(true);

    const bar = () => screen.getByRole("progressbar", { name: "Upload progress" });
    act(() => xhr.progress(512, 2048));
    expect(bar()).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText(/Uploading clip\.mp4… 25%/)).toBeInTheDocument();
    act(() => xhr.progress(1229, 2048));
    expect(bar()).toHaveAttribute("aria-valuenow", "60");

    await act(async () => xhr.respond(200, { id: "a-1", status: "UPLOADED" }));
    expect(await screen.findByText("clip.mp4 uploaded.")).toBeInTheDocument();
    expect(onUploaded).toHaveBeenCalledTimes(1);
  });

  it("shows the server's reason when the upload is refused", async () => {
    server.use(
      http.post("/api/instructor/lessons/l-video/video", () =>
        HttpResponse.json(
          {
            asset: { id: "a-2", status: "AWAITING_UPLOAD", mimeType: "video/mp4", sizeBytes: 10, originalName: "fake.mp4", uploadedAt: null },
            upload: { method: "PUT", url: "/api/instructor/videos/a-2/content", headers: { "Content-Type": "video/mp4" }, completeUrl: null },
          },
          { status: 201 },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<VideoUpload lesson={lesson} locked={false} onUploaded={vi.fn(async () => undefined)} />);
    await user.upload(screen.getByLabelText("Video file"), new File(["not a video"], "fake.mp4", { type: "video/mp4" }));

    await waitFor(() => expect(FakeXhr.last).not.toBeNull());
    await act(async () => FakeXhr.last!.respond(415, { error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "The file is not an MP4 or WebM video" } }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Upload failed: The file is not an MP4 or WebM video");
  });

  it("uploads straight to storage without cookies, then asks the API to verify the file", async () => {
    const presigned = "https://bucket.s3.ap-southeast-1.amazonaws.com/videos/l-video/a-3/original.mp4?X-Amz-Signature=abc";
    let completed = 0;
    server.use(
      http.post("/api/instructor/lessons/l-video/video", () =>
        HttpResponse.json(
          {
            asset: { id: "a-3", status: "AWAITING_UPLOAD", mimeType: "video/mp4", sizeBytes: 2048, originalName: "clip.mp4", uploadedAt: null },
            upload: { method: "PUT", url: presigned, headers: { "Content-Type": "video/mp4" }, completeUrl: "/api/instructor/videos/a-3/complete" },
          },
          { status: 201 },
        ),
      ),
      http.post("/api/instructor/videos/a-3/complete", () => {
        completed += 1;
        return HttpResponse.json({ id: "a-3", status: "UPLOADED", mimeType: "video/mp4", sizeBytes: 2048, originalName: "clip.mp4", uploadedAt: "2026-11-22T10:00:00.000Z" });
      }),
    );
    const onUploaded = vi.fn(async () => undefined);
    const user = userEvent.setup();
    render(<VideoUpload lesson={lesson} locked={false} onUploaded={onUploaded} />);
    const file = new File([new Uint8Array(2048)], "clip.mp4", { type: "video/mp4" });
    await user.upload(screen.getByLabelText("Video file"), file);

    await waitFor(() => expect(FakeXhr.last?.body).toBe(file));
    const xhr = FakeXhr.last!;
    expect(xhr.url).toBe(presigned);
    expect(xhr.withCredentials).toBe(false);
    act(() => xhr.progress(1024, 2048));
    expect(screen.getByRole("progressbar", { name: "Upload progress" })).toHaveAttribute("aria-valuenow", "50");
    expect(completed).toBe(0);

    // S3 answers a successful PUT with an empty body.
    await act(async () => {
      xhr.status = 200;
      xhr.responseText = "";
      xhr.onload?.();
    });
    expect(await screen.findByText("clip.mp4 uploaded.")).toBeInTheDocument();
    expect(completed).toBe(1);
    expect(onUploaded).toHaveBeenCalledTimes(1);
  });

  it("explains a refusal from storage", async () => {
    server.use(
      http.post("/api/instructor/lessons/l-video/video", () =>
        HttpResponse.json(
          {
            asset: { id: "a-4", status: "AWAITING_UPLOAD", mimeType: "video/mp4", sizeBytes: 10, originalName: "clip.mp4", uploadedAt: null },
            upload: { method: "PUT", url: "https://bucket.s3.amazonaws.com/k?sig", headers: { "Content-Type": "video/mp4" }, completeUrl: "/api/instructor/videos/a-4/complete" },
          },
          { status: 201 },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<VideoUpload lesson={lesson} locked={false} onUploaded={vi.fn(async () => undefined)} />);
    await user.upload(screen.getByLabelText("Video file"), new File(["0123456789"], "clip.mp4", { type: "video/mp4" }));
    await waitFor(() => expect(FakeXhr.last).not.toBeNull());
    await act(async () => {
      const xhr = FakeXhr.last!;
      xhr.status = 403;
      xhr.responseText = "<Error><Code>AccessDenied</Code></Error>";
      xhr.onload?.();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Storage refused the file. Please try the upload again.");
  });

  it("refuses files that are not MP4 or WebM before contacting the server", async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<VideoUpload lesson={lesson} locked={false} onUploaded={vi.fn(async () => undefined)} />);
    await user.upload(screen.getByLabelText("Video file"), new File(["x"], "notes.txt", { type: "text/plain" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an MP4 or WebM video file.");
    expect(FakeXhr.last).toBeNull();
  });
});
