import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { instructor } from "../api/endpoints";
import type { TreeLesson, VideoAssetInfo } from "../api/types";
import { Alert, Button, ProgressBar, errorMessage } from "../components/ui";
import { formatBytes, formatDate, formatDuration } from "../lib/format";

const ACCEPTED = ["video/mp4", "video/webm"];

/**
 * Reads the duration from the local file before uploading (browser metadata only).
 * Gives up after a few seconds so an unreadable file never blocks the upload.
 */
function probeDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    let settled = false;
    const timer = setTimeout(() => done(null), 5000);
    const done = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? Math.round(video.duration) : null);
    video.onerror = () => done(null);
    video.src = url;
  });
}

type State =
  | { phase: "idle" }
  | { phase: "uploading"; fileName: string; progress: number }
  | { phase: "verifying"; fileName: string }
  | { phase: "done"; fileName: string }
  | { phase: "error"; message: string };

export function VideoUpload({ lesson, locked, onUploaded }: { lesson: TreeLesson; locked: boolean; onUploaded: () => Promise<unknown> }) {
  const [state, setState] = useState<State>({ phase: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      setState({ phase: "error", message: "Choose an MP4 or WebM video file." });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ phase: "uploading", fileName: file.name, progress: 0 });
    try {
      const duration = await probeDuration(file);
      await instructor.uploadVideo(
        lesson.id,
        file,
        (progress) => setState({ phase: "uploading", fileName: file.name, progress }),
        controller.signal,
        () => setState({ phase: "verifying", fileName: file.name }),
      );
      if (duration && lesson.durationSeconds == null) await instructor.updateLesson(lesson.id, { durationSeconds: duration });
      setState({ phase: "done", fileName: file.name });
      await onUploaded();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") setState({ phase: "idle" });
      else setState({ phase: "error", message: errorMessage(err) });
    } finally {
      abortRef.current = null;
    }
  }

  const video = lesson.video;
  const hasVideo = video && video.status !== "AWAITING_UPLOAD";

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <h4 className="font-medium">Video</h4>
      {hasVideo ? (
        <p className="text-sm text-slate-700">
          <span className="font-medium">{video.originalName}</span> · {formatBytes(video.sizeBytes)} · uploaded {formatDate(video.uploadedAt)}
        </p>
      ) : (
        <p className="text-sm text-slate-600">No video uploaded yet. MP4 or WebM.</p>
      )}

      {hasVideo && <ProcessingStatus video={video} locked={locked} onRetried={onUploaded} />}

      {state.phase === "uploading" && (
        <div className="space-y-1">
          <ProgressBar value={state.progress * 100} label="Upload progress" />
          <div className="flex items-center justify-between text-sm text-slate-600">
            <span>
              Uploading {state.fileName}… {Math.round(state.progress * 100)}%
            </span>
            <Button variant="ghost" onClick={() => abortRef.current?.abort()}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {state.phase === "verifying" && <p className="text-sm text-slate-600">Checking {state.fileName}…</p>}
      {state.phase === "done" && <Alert tone="success">{state.fileName} uploaded.</Alert>}
      {state.phase === "error" && <Alert tone="error">Upload failed: {state.message}</Alert>}

      {!locked && state.phase !== "uploading" && state.phase !== "verifying" && (
        <>
          <input ref={inputRef} type="file" accept={ACCEPTED.join(",")} className="sr-only" onChange={onFile} aria-label="Video file" />
          <Button variant="secondary" onClick={() => inputRef.current?.click()}>
            {hasVideo ? "Replace video" : "Upload video"}
          </Button>
        </>
      )}
    </div>
  );
}

/** Where the uploaded video is in transcoding. The builder refetches while it is pending. */
function ProcessingStatus({ video, locked, onRetried }: { video: VideoAssetInfo; locked: boolean; onRetried: () => Promise<unknown> }) {
  const [retry, setRetry] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: null });
  async function onRetry() {
    setRetry({ busy: true, error: null });
    try {
      await instructor.retryTranscode(video.id);
      await onRetried();
      setRetry({ busy: false, error: null });
    } catch (err) {
      setRetry({ busy: false, error: err });
    }
  }

  if (video.status === "UPLOADED" || video.status === "PROCESSING") {
    return (
      <p role="status" className="text-sm text-slate-600">
        <span className="font-medium">Processing…</span> Converting to streaming formats (360p and 720p). Learners see the original upload until this finishes.
      </p>
    );
  }
  if (video.status === "READY") {
    return (
      <p role="status" className="text-sm text-emerald-700">
        Ready for streaming{video.durationSeconds != null ? ` · ${formatDuration(Math.round(video.durationSeconds))}` : ""}.
      </p>
    );
  }
  if (video.status !== "FAILED") return null;
  return (
    <div className="space-y-2">
      <Alert tone="error">
        Processing failed{video.failureReason ? `: ${video.failureReason}` : "."} Learners still get the original upload.
      </Alert>
      {!locked && (
        <Button variant="secondary" busy={retry.busy} onClick={() => void onRetry()}>
          Retry processing
        </Button>
      )}
      {retry.error !== null && <Alert tone="error">{errorMessage(retry.error)}</Alert>}
    </div>
  );
}
