import type { Prisma, VideoStatus } from "../../generated/prisma/client.js";
import type { Db } from "../../lib/prisma.js";

/**
 * Allowed VideoAsset status changes.
 * - AWAITING_UPLOAD → UPLOADED: the file arrived and passed its checks.
 * - UPLOADED → PROCESSING: a worker started transcoding.
 * - PROCESSING → PROCESSING: the next attempt after a failed one.
 * - PROCESSING → READY / FAILED: done, or out of attempts.
 * - PROCESSING → UPLOADED: an abandoned job (its worker died) is queued again.
 * - FAILED → UPLOADED: the instructor asked for another try.
 */
const TRANSITIONS: Record<VideoStatus, readonly VideoStatus[]> = {
  AWAITING_UPLOAD: ["UPLOADED"],
  UPLOADED: ["PROCESSING"],
  PROCESSING: ["PROCESSING", "READY", "FAILED", "UPLOADED"],
  READY: [],
  FAILED: ["UPLOADED"],
};

export function canTransition(from: VideoStatus, to: VideoStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/**
 * Moves an asset to `to` only if it is still in one of `from`, in a single conditional
 * UPDATE. Returns false when the row changed meanwhile (replaced, already finished,
 * picked up by another worker), so a stale caller never overwrites newer state.
 */
export async function transition(
  db: Db,
  assetId: string,
  from: readonly VideoStatus[],
  to: VideoStatus,
  data: Omit<Prisma.VideoAssetUpdateManyMutationInput, "status"> = {},
): Promise<boolean> {
  for (const status of from) {
    if (!canTransition(status, to)) throw new Error(`Invalid video status change ${status} → ${to}`);
  }
  const { count } = await db.videoAsset.updateMany({
    where: { id: assetId, status: { in: [...from] } },
    data: { ...data, status: to },
  });
  return count === 1;
}
