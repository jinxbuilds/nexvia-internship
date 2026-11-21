export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
export type VideoMimeType = (typeof ALLOWED_VIDEO_TYPES)[number];

/** Bytes needed by `detectVideoType`. */
export const SIGNATURE_LENGTH = 12;

/**
 * Identifies a video container from its first bytes, so the declared
 * Content-Type is not trusted on its own.
 * - MP4 (ISO base media): bytes 4..7 are "ftyp".
 * - WebM (Matroska/EBML): starts with 1A 45 DF A3.
 */
export function detectVideoType(head: Buffer): VideoMimeType | null {
  if (head.length >= 8 && head.subarray(4, 8).toString("latin1") === "ftyp") return "video/mp4";
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return "video/webm";
  return null;
}

export const extensionFor = (mime: VideoMimeType) => (mime === "video/mp4" ? "mp4" : "webm");
