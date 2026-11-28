import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonContent } from "../api/types";
import { VideoLesson } from "../player/VideoLesson";
import { server } from "./server";
import { videoLesson } from "./utils";

// jsdom has no Media Source Extensions, so hls.js is replaced by a stand-in that records
// what the player asks of it and lets the test emit hls.js events.
const fake = vi.hoisted(() => {
  type Handler = (event: string, data: unknown) => void;
  class BaseLoader {
    static requested: string[] = [];
    load(context: { url: string }, _config?: unknown, _callbacks?: unknown) {
      BaseLoader.requested.push(context.url);
    }
  }
  class FakeHls {
    static supported = true;
    static last: FakeHls | null = null;
    static isSupported = () => FakeHls.supported;
    static DefaultConfig = { loader: BaseLoader };
    static Events = { MANIFEST_PARSED: "manifestParsed", LEVEL_SWITCHED: "levelSwitched", ERROR: "error" };
    static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError", OTHER_ERROR: "otherError" };
    static ErrorDetails = { MANIFEST_LOAD_ERROR: "manifestLoadError", FRAG_LOAD_ERROR: "fragLoadError" };
    handlers = new Map<string, Handler[]>();
    sources: string[] = [];
    startLoads: number[] = [];
    attached: HTMLMediaElement | null = null;
    destroyed = false;
    currentLevel = -1;
    constructor(readonly config: { loader: new () => BaseLoader }) {
      FakeHls.last = this;
    }
    on(event: string, handler: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    }
    emit(event: string, data: unknown) {
      for (const h of this.handlers.get(event) ?? []) h(event, data);
    }
    loadSource(url: string) {
      this.sources.push(url);
    }
    attachMedia(media: HTMLMediaElement) {
      this.attached = media;
    }
    startLoad(position: number) {
      this.startLoads.push(position);
    }
    recoverMediaError() {}
    destroy() {
      this.destroyed = true;
    }
  }
  return { FakeHls, BaseLoader };
});
vi.mock("hls.js/light", () => ({ default: fake.FakeHls }));

const CDN = "https://d123.cloudfront.net/videos/l-video/a-1";
const sig = (s: string) => `Policy=p&Signature=${s}&Key-Pair-Id=K1`;
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

function readyLesson(signature = "one"): LessonContent {
  return videoLesson({
    video: {
      status: "READY",
      mimeType: "video/mp4",
      streamUrl: `${CDN}/original.mp4?${sig(signature)}`,
      streamExpiresAt: inAnHour(),
      hlsUrl: `${CDN}/hls/master.m3u8?${sig(signature)}`,
    },
  });
}

async function renderPlayer(lesson: LessonContent) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <VideoLesson lesson={lesson} isLearner={false} />
    </QueryClientProvider>,
  );
  const video = screen.getByTestId("lesson-video") as HTMLVideoElement;
  // hls.js is imported on demand before the mode is chosen.
  await waitFor(() => expect(video).not.toHaveAttribute("data-playback", "loading"));
  // In HLS mode the player creates the hls.js instance in an effect that runs after the mode
  // is rendered. attachMedia is its last call, after every event handler is registered, so
  // wait for it before a test reads the instance or emits events on it.
  if (video.getAttribute("data-playback") === "hls") {
    await waitFor(() => expect(fake.FakeHls.last?.attached).toBe(video));
  }
  return video;
}

const hls = () => fake.FakeHls.last!;

beforeEach(() => {
  fake.FakeHls.supported = true;
  fake.FakeHls.last = null;
  fake.BaseLoader.requested = [];
});
afterEach(() => vi.restoreAllMocks());

describe("HLS playback", () => {
  it("plays the signed master playlist through hls.js, not the original file", async () => {
    const video = await renderPlayer(readyLesson());
    expect(video).toHaveAttribute("data-playback", "hls");
    expect(video).not.toHaveAttribute("src");
    expect(hls().sources).toEqual([`${CDN}/hls/master.m3u8?${sig("one")}`]);
    expect(hls().attached).toBe(video);
  });

  it("signs every playlist and segment request through its loader", async () => {
    await renderPlayer(readyLesson());
    const loader = new (hls().config.loader)();
    // URLs as hls.js resolves them from the relative playlist entries (no query).
    loader.load({ url: `${CDN}/hls/720p/index.m3u8` }, {}, {});
    loader.load({ url: `${CDN}/hls/720p/seg_003.ts` }, {}, {});
    loader.load({ url: "https://other.example/x.ts" }, {}, {});
    expect(fake.BaseLoader.requested).toEqual([
      `${CDN}/hls/720p/index.m3u8?${sig("one")}`,
      `${CDN}/hls/720p/seg_003.ts?${sig("one")}`,
      "https://other.example/x.ts",
    ]);
  });

  it("offers Auto, 720p and 360p and switches the level", async () => {
    await renderPlayer(readyLesson());
    act(() => hls().emit("manifestParsed", { levels: [{ height: 360, bitrate: 900_000 }, { height: 720, bitrate: 3_200_000 }] }));
    act(() => hls().emit("levelSwitched", { level: 1 }));
    const select = screen.getByLabelText("Quality");
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Auto (720p)", "360p", "720p"]);

    await userEvent.setup().selectOptions(select, "360p");
    expect(hls().currentLevel).toBe(0);
    await userEvent.setup().selectOptions(select, "-1");
    expect(hls().currentLevel).toBe(-1);
  });

  it("renews the signature when CloudFront refuses a segment and continues loading", async () => {
    server.use(http.get("/api/lessons/l-video", () => HttpResponse.json(readyLesson("two"))));
    const video = await renderPlayer(readyLesson("one"));
    video.currentTime = 42;
    act(() => hls().emit("error", { fatal: true, type: "networkError", details: "fragLoadError", response: { code: 403 } }));
    await waitFor(() => expect(hls().startLoads).toEqual([42]));

    const loader = new (hls().config.loader)();
    loader.load({ url: `${CDN}/hls/360p/seg_007.ts` }, {}, {});
    expect(fake.BaseLoader.requested.at(-1)).toBe(`${CDN}/hls/360p/seg_007.ts?${sig("two")}`);
  });

  it("falls back to the original MP4 when HLS cannot play", async () => {
    const video = await renderPlayer(readyLesson());
    const instance = hls();
    act(() => instance.emit("error", { fatal: true, type: "otherError", details: "internalException" }));
    expect(instance.destroyed).toBe(true);
    expect(video).toHaveAttribute("data-playback", "mp4");
    expect(video.getAttribute("src")).toBe(`${CDN}/original.mp4?${sig("one")}`);
    expect(screen.queryByLabelText("Quality")).toBeNull();
  });

  it("plays the original MP4 in browsers without Media Source Extensions", async () => {
    fake.FakeHls.supported = false;
    const video = await renderPlayer(readyLesson());
    expect(video).toHaveAttribute("data-playback", "mp4");
    expect(fake.FakeHls.last).toBeNull();
  });

  it("shows Processing… and plays the original while transcoding", async () => {
    const lesson = readyLesson();
    const video = await renderPlayer({ ...lesson, video: { ...lesson.video!, status: "PROCESSING", hlsUrl: null } });
    expect(video).toHaveAttribute("data-playback", "mp4");
    expect(screen.getByRole("status")).toHaveTextContent("Processing…");
  });
});
