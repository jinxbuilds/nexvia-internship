import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { CourseTree, TreeLesson, VideoAssetInfo } from "../api/types";
import { hasPendingVideo } from "../instructor/CourseBuilderPage";
import { VideoUpload } from "../instructor/VideoUpload";
import { server } from "./server";

const asset = (overrides: Partial<VideoAssetInfo>): VideoAssetInfo => ({
  id: "a-1",
  status: "UPLOADED",
  mimeType: "video/mp4",
  sizeBytes: 10_058_063,
  originalName: "bbb-60s-720p.mp4",
  uploadedAt: "2026-11-23T10:00:00.000Z",
  durationSeconds: null,
  failureReason: null,
  readyAt: null,
  ...overrides,
});

const lessonWith = (video: VideoAssetInfo | null): TreeLesson => ({
  id: "l-video",
  title: "Welcome",
  type: "VIDEO",
  position: 1,
  textContent: null,
  durationSeconds: null,
  video,
  quiz: null,
});

describe("video processing status in the course builder", () => {
  it("shows Processing… while the video is queued or transcoding", () => {
    for (const status of ["UPLOADED", "PROCESSING"] as const) {
      const { unmount } = render(<VideoUpload lesson={lessonWith(asset({ status }))} locked={false} onUploaded={vi.fn()} />);
      expect(screen.getByRole("status")).toHaveTextContent("Processing…");
      expect(screen.getByText("bbb-60s-720p.mp4")).toBeInTheDocument();
      unmount();
    }
  });

  it("shows when the video is ready, with its measured duration", () => {
    render(<VideoUpload lesson={lessonWith(asset({ status: "READY", durationSeconds: 60.04 }))} locked={false} onUploaded={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Ready for streaming · 1m.");
  });

  it("shows the failure reason and retries on request", async () => {
    const retried: string[] = [];
    server.use(
      http.post("/api/instructor/videos/:assetId/retry", ({ params }) => {
        retried.push(String(params.assetId));
        return HttpResponse.json({ id: params.assetId, status: "UPLOADED", queued: true }, { status: 202 });
      }),
    );
    const onUploaded = vi.fn(async () => undefined);
    render(<VideoUpload lesson={lessonWith(asset({ status: "FAILED", failureReason: "ffmpeg exited with code 1" }))} locked={false} onUploaded={onUploaded} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Processing failed: ffmpeg exited with code 1");

    await userEvent.setup().click(screen.getByRole("button", { name: "Retry processing" }));
    expect(retried).toEqual(["a-1"]);
    expect(onUploaded).toHaveBeenCalledTimes(1);
  });

  it("shows a refused retry", async () => {
    server.use(
      http.post("/api/instructor/videos/:assetId/retry", () =>
        HttpResponse.json({ error: { code: "NOT_FAILED", message: "Only a video whose processing failed can be retried" } }, { status: 409 }),
      ),
    );
    render(<VideoUpload lesson={lessonWith(asset({ status: "FAILED" }))} locked={false} onUploaded={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry processing" }));
    expect(await screen.findByText("Only a video whose processing failed can be retried")).toBeInTheDocument();
  });

  it("polls the course only while a video is pending", () => {
    const tree = (status: VideoAssetInfo["status"] | null) =>
      ({ sections: [{ lessons: [lessonWith(status ? asset({ status }) : null)] }] }) as unknown as CourseTree;
    expect(hasPendingVideo(tree("UPLOADED"))).toBe(true);
    expect(hasPendingVideo(tree("PROCESSING"))).toBe(true);
    for (const status of ["READY", "FAILED", "AWAITING_UPLOAD", null] as const) expect(hasPendingVideo(tree(status))).toBe(false);
    expect(hasPendingVideo(undefined)).toBe(false);
  });
});
