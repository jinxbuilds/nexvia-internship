import { useEffect, useRef, type RefObject } from "react";

export const SAVE_INTERVAL_MS = 10_000;

interface Options {
  /** Seconds to seek to once the video's metadata has loaded. */
  initialPosition: number;
  /** Persists the position (whole seconds). */
  save: (positionSeconds: number) => void;
  /** False for previews (instructor / admin): no seek, no saves. */
  enabled: boolean;
}

/**
 * Resumes a video at the saved position and saves the position while watching:
 * every SAVE_INTERVAL_MS during playback, on pause and seek, when the tab is
 * hidden, and when the lesson is left. Unchanged positions are not re-sent.
 */
export function useVideoResume(videoRef: RefObject<HTMLVideoElement | null>, { initialPosition, save, enabled }: Options) {
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !enabled) return;
    let lastSaved = Math.floor(initialPosition);

    const persist = () => {
      const position = Math.floor(video.currentTime);
      if (!Number.isFinite(position) || position === lastSaved) return;
      lastSaved = position;
      saveRef.current(position);
    };

    const seekToSaved = () => {
      // A position at the very end would just show the last frame; start over instead.
      const nearEnd = Number.isFinite(video.duration) && initialPosition >= video.duration - 2;
      if (initialPosition > 0 && !nearEnd) video.currentTime = initialPosition;
    };
    if (video.readyState >= 1) seekToSaved();
    else video.addEventListener("loadedmetadata", seekToSaved, { once: true });

    const timer = setInterval(() => {
      if (!video.paused) persist();
    }, SAVE_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") persist();
    };

    video.addEventListener("pause", persist);
    video.addEventListener("seeked", persist);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      persist();
      clearInterval(timer);
      video.removeEventListener("loadedmetadata", seekToSaved);
      video.removeEventListener("pause", persist);
      video.removeEventListener("seeked", persist);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [videoRef, initialPosition, enabled]);
}
