import type { ByteRange } from "./storage.js";

export type RangeResult =
  | { kind: "full" }
  | { kind: "partial"; range: ByteRange }
  | { kind: "unsatisfiable" };

/**
 * Parses a single-range `Range` header (RFC 9110 §14.2) against a file size.
 * Supported forms: `bytes=start-end`, `bytes=start-` and `bytes=-suffixLength`.
 * A missing, malformed or multi-range header yields the full file, which the
 * RFC allows a server to do; media players only ever send single ranges.
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  if (!header) return { kind: "full" };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return { kind: "full" };
  const [, startText = "", endText = ""] = match;
  if (startText === "" && endText === "") return { kind: "full" };

  if (startText === "") {
    // Suffix range: the last N bytes.
    const length = Number(endText);
    if (length === 0 || size === 0) return { kind: "unsatisfiable" };
    return { kind: "partial", range: { start: Math.max(0, size - length), end: size - 1 } };
  }

  const start = Number(startText);
  if (start >= size) return { kind: "unsatisfiable" };
  const end = endText === "" ? size - 1 : Math.min(Number(endText), size - 1);
  if (end < start) return { kind: "full" };
  return { kind: "partial", range: { start, end } };
}
