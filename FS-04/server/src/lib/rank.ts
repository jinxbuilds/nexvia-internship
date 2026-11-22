import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { badRequest } from "./errors.js";

/**
 * Fractional-index rank strictly between `prev` and `next` (either may be null
 * for the start/end of a column). Ranks are compared byte-wise, which is why the
 * Issue.rank column uses COLLATE "C".
 */
export function rankBetween(prev: string | null, next: string | null): string {
  if (prev !== null && next !== null && prev >= next) {
    throw badRequest("The neighbouring issues are not in order; reload the board and try again");
  }
  return generateKeyBetween(prev, next);
}

/** `count` increasing ranks placed after `last` (the end of a column). */
export function ranksAfter(last: string | null, count: number): string[] {
  return generateNKeysBetween(last, null, count);
}
