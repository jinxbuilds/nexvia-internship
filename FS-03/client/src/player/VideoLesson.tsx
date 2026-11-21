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

  const streamUrl = lesson.video?.streamUrl;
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
          onError={() => setPlaybackError(true)}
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
