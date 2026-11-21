import { badRequest } from "./errors.js";

/**
 * Checks that a reorder request lists exactly the current children: same ids,
 * no duplicates, nothing missing or foreign.
 */
export function assertSameSet(currentIds: string[], requestedIds: string[], what: string): void {
  const current = new Set(currentIds);
  const requested = new Set(requestedIds);
  const sameSize = current.size === requested.size && requested.size === requestedIds.length;
  if (!sameSize || requestedIds.some((id) => !current.has(id))) {
    throw badRequest(`The new order must list every ${what} of this parent exactly once`, undefined, "INVALID_ORDER");
  }
}

/**
 * Rewrites `position` to 0..n-1 in the given order. Positions are unique per
 * parent, so rows are first moved to temporary negative positions to avoid
 * colliding with each other mid-update. Call inside a transaction.
 */
export async function rewritePositions(
  orderedIds: string[],
  update: (id: string, position: number) => Promise<unknown>,
): Promise<void> {
  for (const [i, id] of orderedIds.entries()) await update(id, -(i + 1));
  for (const [i, id] of orderedIds.entries()) await update(id, i);
}
