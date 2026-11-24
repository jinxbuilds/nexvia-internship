import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonContent } from "../api/types";
import { SAVE_INTERVAL_MS, useVideoResume } from "../player/useVideoResume";
import { VideoLesson } from "../player/VideoLesson";
import { server } from "./server";
import { videoLesson } from "./utils";

// jsdom has no media pipeline, so the few media properties the player uses are
// simulated: a 60-second video whose time and paused state the test controls.
const media = { duration: 60, paused: true, readyState: 0 };
const times = new WeakMap<HTMLMediaElement, number>();
const originals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  media.duration = 60;
  media.paused = true;
  media.readyState = 0;
  const props: Record<string, PropertyDescriptor> = {
    duration: { get: () => media.duration, configurable: true },
    paused: { get: () => media.paused, configurable: true },
    readyState: { get: () => media.readyState, configurable: true },
    currentTime: {
      get(this: HTMLMediaElement) {
        return times.get(this) ?? 0;
      },
      set(this: HTMLMediaElement, value: number) {
        times.set(this, value);
      },
      configurable: true,
    },
  };
  for (const [name, descriptor] of Object.entries(props)) {
    originals.set(name, Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name));
    Object.defineProperty(HTMLMediaElement.prototype, name, descriptor);
  }
});

afterEach(() => {
  vi.useRealTimers();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(HTMLMediaElement.prototype, name, descriptor);
  }
  originals.clear();
});

function Harness({ initialPosition, save, enabled = true }: { initialPosition: number; save: (s: number) => void; enabled?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useVideoResume(ref, { initialPosition, save, enabled });
  return <video ref={ref} data-testid="video" />;
}

describe("useVideoResume (timing)", () => {
  beforeEach(() => vi.useFakeTimers());

  it("seeks to the saved position and saves on an interval, on pause, on seek and on leave", () => {
    const save = vi.fn();
    const { unmount } = render(<Harness initialPosition={42} save={save} />);
    const video = screen.getByTestId("video") as HTMLVideoElement;

    fireEvent(video, new Event("loadedmetadata"));
    expect(video.currentTime).toBe(42);
    // The seek itself does not re-save the position it came from.
    fireEvent(video, new Event("seeked"));
    expect(save).not.toHaveBeenCalled();

    media.paused = false;
    video.currentTime = 50.7;
    act(() => vi.advanceTimersByTime(SAVE_INTERVAL_MS));
    expect(save).toHaveBeenLastCalledWith(50);

    video.currentTime = 55.2;
    media.paused = true;
    fireEvent(video, new Event("pause"));
    expect(save).toHaveBeenLastCalledWith(55);

    // Paused: the interval sends nothing.
    act(() => vi.advanceTimersByTime(SAVE_INTERVAL_MS * 3));
    expect(save).toHaveBeenCalledTimes(2);

    video.currentTime = 20;
    fireEvent(video, new Event("seeked"));
    expect(save).toHaveBeenLastCalledWith(20);

    video.currentTime = 33;
    unmount();
    expect(save).toHaveBeenLastCalledWith(33);
    expect(save).toHaveBeenCalledTimes(4);
  });

  it("saves when the tab is hidden", () => {
    const save = vi.fn();
    render(<Harness initialPosition={0} save={save} />);
    const video = screen.getByTestId("video") as HTMLVideoElement;

    video.currentTime = 12;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    visibility.mockRestore();
    expect(save).toHaveBeenCalledWith(12);
  });

  it("seeks immediately when metadata is already loaded", () => {
    media.readyState = 1;
    render(<Harness initialPosition={30} save={vi.fn()} />);
    expect((screen.getByTestId("video") as HTMLVideoElement).currentTime).toBe(30);
  });

  it("starts from the beginning when the saved position is at the very end", () => {
    render(<Harness initialPosition={59} save={vi.fn()} />);
    const video = screen.getByTestId("video") as HTMLVideoElement;
    fireEvent(video, new Event("loadedmetadata"));
    expect(video.currentTime).toBe(0);
  });

  it("does nothing when disabled (instructor / admin preview)", () => {
    const save = vi.fn();
    const { unmount } = render(<Harness initialPosition={30} save={save} enabled={false} />);
    const video = screen.getByTestId("video") as HTMLVideoElement;
    fireEvent(video, new Event("loadedmetadata"));
    media.paused = false;
    video.currentTime = 40;
    act(() => vi.advanceTimersByTime(SAVE_INTERVAL_MS));
    fireEvent(video, new Event("pause"));
    unmount();
    expect(video.currentTime).toBe(40);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("VideoLesson (API)", () => {
  function progressApi() {
    const saved: number[] = [];
    server.use(
      http.put("/api/lessons/l-video/progress", async ({ request }) => {
        const { positionSeconds } = (await request.json()) as { positionSeconds: number };
        saved.push(positionSeconds);
        return HttpResponse.json({ lessonId: "l-video", completedAt: null, videoPositionSeconds: positionSeconds });
      }),
      http.get("/api/learn/enrollments", () => HttpResponse.json({ data: [] })),
    );
    return saved;
  }

  function renderVideo(lesson: LessonContent, isLearner = true) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["lesson", lesson.id], lesson);
    const view = render(
      <QueryClientProvider client={queryClient}>
        <VideoLesson lesson={lesson} isLearner={isLearner} />
      </QueryClientProvider>,
    );
    return { ...view, video: screen.queryByTestId("lesson-video") as HTMLVideoElement, queryClient };
  }

  it("streams from the API, resumes, and saves the position to the server", async () => {
    const saved = progressApi();
    const { video, unmount, queryClient } = renderVideo(videoLesson({ progress: { completedAt: null, videoPositionSeconds: 42 } }));

    expect(video.getAttribute("src")).toBe("/api/lessons/l-video/video");
    expect(screen.getByText("Resuming from 42s.")).toBeInTheDocument();
    fireEvent(video, new Event("loadedmetadata"));
    expect(video.currentTime).toBe(42);

    video.currentTime = 47;
    fireEvent(video, new Event("pause"));
    await waitFor(() => expect(saved).toEqual([47]));
    // The cached lesson follows, so coming back resumes from the new position.
    await waitFor(() => expect(queryClient.getQueryData<LessonContent>(["lesson", "l-video"])?.progress.videoPositionSeconds).toBe(47));

    video.currentTime = 52;
    unmount();
    await waitFor(() => expect(saved).toEqual([47, 52]));
  });

  it("does not record progress in preview", async () => {
    const saved = progressApi();
    const { video, unmount } = renderVideo(videoLesson({ viewer: "OWNER", progress: { completedAt: null, videoPositionSeconds: 30 } }), false);
    fireEvent(video, new Event("loadedmetadata"));
    expect(screen.queryByText(/Resuming from/)).not.toBeInTheDocument();
    video.currentTime = 20;
    fireEvent(video, new Event("pause"));
    unmount();
    await new Promise((r) => setTimeout(r, 50));
    expect(saved).toEqual([]);
  });

  it("plays a signed URL as-is and fetches a fresh one once it has expired, keeping the position", async () => {
    progressApi();
    const expired = "https://media.example.test/videos/l-video/a/original.mp4?Policy=old&Signature=old&Key-Pair-Id=K";
    const fresh = "https://media.example.test/videos/l-video/a/original.mp4?Policy=new&Signature=new&Key-Pair-Id=K";
    server.use(
      http.get("/api/lessons/l-video", () =>
        HttpResponse.json(
          videoLesson({ video: { status: "UPLOADED", mimeType: "video/mp4", hlsUrl: null, streamUrl: fresh, streamExpiresAt: new Date(Date.now() + 1_800_000).toISOString() } }),
        ),
      ),
    );
    const { video } = renderVideo(
      videoLesson({ video: { status: "UPLOADED", mimeType: "video/mp4", hlsUrl: null, streamUrl: expired, streamExpiresAt: new Date(Date.now() - 1000).toISOString() } }),
      false,
    );
    expect(video.getAttribute("src")).toBe(expired);

    video.currentTime = 33;
    fireEvent(video, new Event("error"));
    await waitFor(() => expect(video.getAttribute("src")).toBe(fresh));
    fireEvent(video, new Event("loadedmetadata"));
    expect(video.currentTime).toBe(33);
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });

  it("reports a playback error when the URL has not expired", () => {
    progressApi();
    const { video } = renderVideo(
      videoLesson({
        video: { status: "UPLOADED", mimeType: "video/mp4", hlsUrl: null, streamUrl: "https://media.example.test/x", streamExpiresAt: new Date(Date.now() + 1_800_000).toISOString() },
      }),
      false,
    );
    fireEvent(video, new Event("error"));
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
  });

  it("explains when the instructor has not uploaded the video yet", () => {
    progressApi();
    renderVideo(videoLesson({ video: { status: null, mimeType: null, hlsUrl: null, streamUrl: null, streamExpiresAt: null } }));
    expect(screen.getByText(/has not uploaded it/)).toBeInTheDocument();
  });
});
