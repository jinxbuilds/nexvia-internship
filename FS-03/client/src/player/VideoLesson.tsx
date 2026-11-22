import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { apiUrl } from "../api/client";
import { learn } from "../api/endpoints";
import type { LessonContent } from "../api/types";
import { Alert } from "../components/ui";
import { formatDuration } from "../lib/format";
import { useVideoResume } from "./useVideoResume";

/** Mount with key={lesson.id}: the resume position is read once per lesson. */
export function VideoLesson({ lesson, isLearner }: { lesson: LessonContent; isLearner: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const queryClient = useQueryClient();
  const [initialPosition] = useState(lesson.progress.videoPositionSeconds);
  const [saveError, setSaveError] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  // Captured once: a refetch of the lesson (e.g. on window focus) signs a new URL, and swapping
  // it in would restart the video. A new URL is only fetched when the current one has expired.
  const [source, setSource] = useState(() => ({
    url: lesson.video?.streamUrl ?? null,
    expiresAt: lesson.video?.streamExpiresAt ? Date.parse(lesson.video.streamExpiresAt) : null,
  }));
  const renewedRef = useRef(false);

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

  /**
   * A signed CloudFront URL is refused once it expires, which shows up as a media error
   * on the next request (for example a seek). Fetch a fresh URL once and continue at the
   * same position; any other error is shown to the user.
   */
  const onError = () => {
    const video = videoRef.current;
    const expired = source.expiresAt !== null && Date.now() >= source.expiresAt - 30_000;
    if (!video || !expired || renewedRef.current) {
      setPlaybackError(true);
      return;
    }
    renewedRef.current = true;
    const position = video.currentTime;
    const wasPlaying = !video.paused;
    learn
      .lesson(lesson.id)
      .then((fresh) => {
        const url = fresh.video?.streamUrl;
        if (!url) throw new Error("no stream URL");
        video.addEventListener(
          "loadedmetadata",
          () => {
            video.currentTime = position;
            if (wasPlaying) void video.play().catch(() => undefined);
            renewedRef.current = false;
          },
          { once: true },
        );
        setSource({ url, expiresAt: fresh.video?.streamExpiresAt ? Date.parse(fresh.video.streamExpiresAt) : null });
      })
      .catch(() => setPlaybackError(true));
  };

  const streamUrl = source.url;
  if (!streamUrl) {
    return <Alert tone="warning">This video is not available yet. The instructor has not uploaded it.</Alert>;
  }

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          src={apiUrl(streamUrl)}
          controls
          preload="metadata"
          playsInline
          className="aspect-video w-full"
          onError={onError}
          data-testid="lesson-video"
        >
          Your browser cannot play this video.
        </video>
      </div>
      {isLearner && initialPosition > 0 && (
        <p className="text-sm text-slate-600">Resuming from {formatDuration(initialPosition)}.</p>
      )}
      {playbackError && <Alert tone="error">The video could not be loaded. Try reloading the page.</Alert>}
      {saveError && <Alert tone="warning">Your playback position could not be saved. It will be retried as you watch.</Alert>}
    </div>
  );
}
