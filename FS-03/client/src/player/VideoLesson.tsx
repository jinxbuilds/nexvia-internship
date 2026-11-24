import { useQueryClient } from "@tanstack/react-query";
import type Hls from "hls.js";
import type { ErrorData, HlsConfig, Loader, LoaderCallbacks, LoaderConfiguration, LoaderContext } from "hls.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../api/client";
import { learn } from "../api/endpoints";
import type { LessonContent } from "../api/types";
import { Alert } from "../components/ui";
import { formatDuration } from "../lib/format";
import { withSignature } from "./hls-signing";
import { choosePlayback, type PlaybackMode } from "./playback-mode";
import { useVideoResume } from "./useVideoResume";

/** Renew a signed URL this long before it expires, so playback never hits an expired one. */
const RENEW_BEFORE_MS = 2 * 60 * 1000;

interface QualityLevel {
  index: number;
  height: number;
  bitrate: number;
}

const parseExpiry = (value: string | null | undefined) => (value ? Date.parse(value) : null);

type HlsClass = typeof Hls;
/**
 * hls.js (light build: no subtitles, alternate audio or DRM, none of which these streams use)
 * is loaded only when a lesson has HLS to play, so it stays out of the main bundle.
 */
const loadHls = () => import("hls.js/light").then((m) => m.default as HlsClass);

/** Mount with key={lesson.id}: the resume position and the playback mode are chosen once per lesson. */
export function VideoLesson({ lesson, isLearner }: { lesson: LessonContent; isLearner: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const queryClient = useQueryClient();
  const [initialPosition] = useState(lesson.progress.videoPositionSeconds);
  const [saveError, setSaveError] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const sources = { hlsUrl: lesson.video?.hlsUrl ?? null, streamUrl: lesson.video?.streamUrl ?? null };
  // "loading" while hls.js is fetched to find out whether this browser can play HLS.
  const [mode, setMode] = useState<PlaybackMode | "loading">(() => (sources.hlsUrl ? "loading" : choosePlayback(sources, false)));
  const HlsRef = useRef<HlsClass | null>(null);
  // Captured once: a refetch of the lesson (e.g. on window focus) signs new URLs, and swapping
  // the MP4 source in would restart the video. A new URL is only fetched near or after expiry.
  const [mp4Url, setMp4Url] = useState(lesson.video?.streamUrl ?? null);
  const expiresAtRef = useRef(parseExpiry(lesson.video?.streamExpiresAt));
  // The signed master URL whose query the HLS loader copies onto every request; renewal replaces it.
  const hlsMasterRef = useRef(lesson.video?.hlsUrl ?? null);
  const hlsRef = useRef<Hls | null>(null);
  const renewingRef = useRef<Promise<void> | null>(null);
  const pendingMp4Ref = useRef<string | null>(null);
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [selectedLevel, setSelectedLevel] = useState(-1);
  const [playingLevel, setPlayingLevel] = useState<number | null>(null);

  const save = useCallback(
    (positionSeconds: number) => {
      learn
        .savePosition(lesson.id, positionSeconds)
        .then(() => {
          setSaveError(false);
          // Keep cached copies in step so returning to the lesson resumes here.
          queryClient.setQueryData<LessonContent>(["lesson", lesson.id], (old) =>
            old ? { ...old, progress: { ...old.progress, videoPositionSeconds: positionSeconds } } : old,
          );
          void queryClient.invalidateQueries({ queryKey: ["enrollments"] });
        })
        .catch(() => setSaveError(true));
    },
    [lesson.id, queryClient],
  );

  useVideoResume(videoRef, { initialPosition, save, enabled: isLearner });

  /** Fetches freshly signed URLs (one request at a time). Returns the fresh MP4 URL. */
  const renew = useCallback(async () => {
    renewingRef.current ??= learn
      .lesson(lesson.id)
      .then((fresh) => {
        expiresAtRef.current = parseExpiry(fresh.video?.streamExpiresAt);
        if (fresh.video?.hlsUrl) hlsMasterRef.current = fresh.video.hlsUrl;
        if (fresh.video?.streamUrl) pendingMp4Ref.current = fresh.video.streamUrl;
      })
      .finally(() => {
        renewingRef.current = null;
      });
    await renewingRef.current;
    return pendingMp4Ref.current;
  }, [lesson.id]);

  const isExpired = () => expiresAtRef.current !== null && Date.now() >= expiresAtRef.current - 30_000;

  /** Continue from the same position with another source (after renewal or when leaving HLS). */
  const resumeAt = (position: number, wasPlaying: boolean) => {
    const video = videoRef.current;
    if (!video) return;
    video.addEventListener(
      "loadedmetadata",
      () => {
        video.currentTime = position;
        if (wasPlaying) void video.play().catch(() => undefined);
      },
      { once: true },
    );
  };

  /** HLS cannot continue in this browser or for this file: play the original upload instead. */
  const fallBackToMp4 = useCallback(() => {
    const video = videoRef.current;
    // Prefer a URL signed by a renewal over the one captured at mount, which may have expired.
    const url = pendingMp4Ref.current ?? mp4Url;
    if (!url || !video) {
      setPlaybackError(true);
      return;
    }
    resumeAt(video.currentTime, !video.paused);
    setLevels([]);
    setMp4Url(url);
    setMode("mp4");
  }, [mp4Url]);

  // Load hls.js and decide between HLS and the original file.
  useEffect(() => {
    if (mode !== "loading") return;
    let cancelled = false;
    loadHls()
      .then((HlsClass) => {
        HlsRef.current = HlsClass;
        if (!cancelled) setMode(choosePlayback(sources, HlsClass.isSupported()));
      })
      .catch(() => {
        if (!cancelled) setMode(choosePlayback(sources, false));
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  // HLS playback through hls.js (Media Source Extensions).
  useEffect(() => {
    const video = videoRef.current;
    const master = hlsMasterRef.current;
    const Hls = HlsRef.current;
    if (mode !== "hls" || !video || !master || !Hls) return;

    // hls.js uses this loader for the master playlist, the variant playlists and every segment.
    const Base = Hls.DefaultConfig.loader as new (config: HlsConfig) => Loader<LoaderContext>;
    class SignedLoader extends Base {
      override load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
        context.url = withSignature(context.url, hlsMasterRef.current ?? master!);
        super.load(context, config, callbacks);
      }
    }

    let mediaRecovered = false;
    const hls = new Hls({
      loader: SignedLoader,
      // Local storage serves HLS from the API, which needs the session cookie when the API
      // is on another origin. Signed CloudFront requests are sent without credentials.
      xhrSetup: (xhr, url) => {
        xhr.withCredentials = !new URL(url, window.location.href).searchParams.has("Signature");
      },
    });
    hlsRef.current = hls;

    hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
      setLevels(data.levels.map((level, index) => ({ index, height: level.height, bitrate: level.bitrate })));
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => setPlayingLevel(data.level));
    hls.on(Hls.Events.ERROR, (_event, data: ErrorData) => {
      if (!data.fatal) return;
      const refused = data.response?.code === 403;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && (refused || isExpired())) {
        // The signature expired: sign again and carry on loading from where playback is.
        renew()
          .then(() => {
            if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) hls.loadSource(apiUrl(hlsMasterRef.current!));
            else hls.startLoad(video.currentTime);
          })
          .catch(() => fallBackToMp4());
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
        mediaRecovered = true;
        hls.recoverMediaError();
        return;
      }
      fallBackToMp4();
    });

    hls.loadSource(apiUrl(master));
    hls.attachMedia(video);
    return () => {
      hls.destroy();
      hlsRef.current = null;
    };
  }, [mode]);

  // HLS reads the signature on every request, so it is renewed ahead of expiry without interrupting playback.
  useEffect(() => {
    if (mode !== "hls" || expiresAtRef.current === null) return;
    const timer = setInterval(() => {
      if (expiresAtRef.current !== null && Date.now() >= expiresAtRef.current - RENEW_BEFORE_MS) void renew().catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [mode, renew]);

  /**
   * MP4: a signed CloudFront URL is refused once it expires, which shows up as a media error
   * on the next request (for example a seek). Fetch a fresh URL once and continue at the
   * same position; any other error is shown to the user.
   */
  const renewedMp4Ref = useRef(false);
  const onMp4Error = () => {
    const video = videoRef.current;
    if (mode !== "mp4") return;
    if (!video || !isExpired() || renewedMp4Ref.current) {
      setPlaybackError(true);
      return;
    }
    renewedMp4Ref.current = true;
    const position = video.currentTime;
    const wasPlaying = !video.paused;
    renew()
      .then((url) => {
        if (!url) throw new Error("no stream URL");
        video.addEventListener("loadedmetadata", () => (renewedMp4Ref.current = false), { once: true });
        resumeAt(position, wasPlaying);
        setMp4Url(url);
      })
      .catch(() => setPlaybackError(true));
  };

  const chooseLevel = (index: number) => {
    setSelectedLevel(index);
    // currentLevel switches at once (drops the buffer); -1 returns to automatic selection.
    if (hlsRef.current) hlsRef.current.currentLevel = index;
  };

  if (mode === "none") {
    return <Alert tone="warning">This video is not available yet. The instructor has not uploaded it.</Alert>;
  }

  const status = lesson.video?.status;
  const processing = status === "UPLOADED" || status === "PROCESSING";
  const autoLabel = selectedLevel === -1 && playingLevel !== null && levels[playingLevel] ? `Auto (${levels[playingLevel].height}p)` : "Auto";

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          src={mode === "mp4" && mp4Url ? apiUrl(mp4Url) : undefined}
          controls
          preload="metadata"
          playsInline
          className="aspect-video w-full"
          onError={onMp4Error}
          data-testid="lesson-video"
          data-playback={mode}
        >
          Your browser cannot play this video.
        </video>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {processing ? (
          <p role="status" className="text-sm text-slate-600">
            <span className="font-medium">Processing…</span> Streaming versions in several qualities are being prepared; the original upload plays meanwhile.
          </p>
        ) : (
          <span />
        )}
        {mode === "hls" && levels.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            Quality
            <select
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
              value={selectedLevel}
              onChange={(e) => chooseLevel(Number(e.target.value))}
            >
              <option value={-1}>{autoLabel}</option>
              {levels.map((level) => (
                <option key={level.index} value={level.index}>
                  {level.height}p
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {isLearner && initialPosition > 0 && (
        <p className="text-sm text-slate-600">Resuming from {formatDuration(initialPosition)}.</p>
      )}
      {playbackError && <Alert tone="error">The video could not be loaded. Try reloading the page.</Alert>}
      {saveError && <Alert tone="warning">Your playback position could not be saved. It will be retried as you watch.</Alert>}
    </div>
  );
}
