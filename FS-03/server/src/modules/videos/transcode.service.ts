import { env } from "../../config/env.js";
import { conflict, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { transcodeJobStarter } from "../../queue/job-starter.js";
import { TRANSCODE_ATTEMPTS, enqueueTranscode, isJobLocked, transcodeQueue } from "../../queue/transcode-queue.js";
import { transition } from "./transcode-state.js";

const ENQUEUE_TIMEOUT_MS = 5000;

/**
 * Queues a transcode without failing the caller: if Redis is unreachable the asset
 * stays UPLOADED and `reconcileTranscodes` queues it later. Returns whether it was queued.
 * Once queued, a worker execution is started (in the background; a no-op locally).
 */
export async function queueTranscode(assetId: string): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      enqueueTranscode(assetId),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), ENQUEUE_TIMEOUT_MS);
      }),
    ]);
    void transcodeJobStarter().start("upload");
    return true;
  } catch (err) {
    logger.error({ err, assetId }, "could not queue the transcode job; it will be queued by reconciliation");
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Instructor action: another round of attempts for a video whose transcoding FAILED. */
export async function retryTranscode(assetId: string, instructorId: string) {
  const asset = await prisma.videoAsset.findFirst({
    where: { id: assetId, lesson: { section: { course: { instructorId } } } },
    select: { id: true, status: true },
  });
  if (!asset) throw notFound("Video");
  if (asset.status !== "FAILED") throw conflict("Only a video whose processing failed can be retried", "NOT_FAILED");
  const moved = await transition(prisma, asset.id, ["FAILED"], "UPLOADED", { failureReason: null, transcodeAttempts: 0 });
  if (!moved) throw conflict("The video changed in the meantime; reload and try again", "NOT_FAILED");
  const queued = await queueTranscode(asset.id);
  return { id: asset.id, status: "UPLOADED" as const, queued };
}

export interface ReconcileResult {
  queued: number;
  recovered: number;
  failed: number;
  locked: number;
}

export const ABANDONED_REASON = "The worker stopped during transcoding and the attempt limit was reached";

/**
 * Makes sure every asset that still needs transcoding has a job. Redis has no persistence,
 * so jobs vanish when it restarts; queuing is idempotent per asset, so this runs at API
 * start-up and hourly.
 *
 * It also recovers abandoned jobs. When a worker replica dies mid-transcode (killed,
 * replica timeout, restart), its job stays in BullMQ's `active` list: no worker would take
 * it again, and re-adding the same job id is a no-op. An asset PROCESSING for longer than
 * TRANSCODE_STUCK_AFTER_MS whose job holds no lock is therefore taken back: the job is
 * removed and the asset queued again, or marked FAILED once its attempts are used up.
 *
 * Finally, if jobs are waiting, a worker execution is started, which covers a start that
 * failed or was missed when the job was queued.
 */
export async function reconcileTranscodes(now = new Date()): Promise<ReconcileResult> {
  const result: ReconcileResult = { queued: 0, recovered: 0, failed: 0, locked: 0 };
  const stuckBefore = new Date(now.getTime() - env.TRANSCODE_STUCK_AFTER_MS);
  const assets = await prisma.videoAsset.findMany({
    where: { status: { in: ["UPLOADED", "PROCESSING"] } },
    select: { id: true, status: true, processingStartedAt: true, transcodeAttempts: true },
    orderBy: { uploadedAt: "asc" },
  });

  for (const asset of assets) {
    const stuck = asset.status === "PROCESSING" && asset.processingStartedAt !== null && asset.processingStartedAt < stuckBefore;
    if (!stuck) {
      await enqueueTranscode(asset.id);
      result.queued += 1;
      continue;
    }

    if (await isJobLocked(asset.id)) {
      // A worker is still renewing its lock: a long transcode, not a dead one.
      result.locked += 1;
      continue;
    }
    const job = await transcodeQueue().getJob(asset.id);
    if (job) {
      try {
        await job.remove();
      } catch (err) {
        // Picked up by a worker between the two checks; leave it alone.
        logger.info({ assetId: asset.id, err: (err as Error).message }, "abandoned transcode job is locked again");
        result.locked += 1;
        continue;
      }
    }

    if (asset.transcodeAttempts >= TRANSCODE_ATTEMPTS) {
      if (await transition(prisma, asset.id, ["PROCESSING"], "FAILED", { failureReason: ABANDONED_REASON })) result.failed += 1;
      logger.warn({ assetId: asset.id }, "abandoned transcode marked FAILED");
      continue;
    }
    if (await transition(prisma, asset.id, ["PROCESSING"], "UPLOADED")) {
      await enqueueTranscode(asset.id);
      result.recovered += 1;
      logger.warn({ assetId: asset.id, attempts: asset.transcodeAttempts }, "abandoned transcode queued again");
    }
  }

  if (result.queued + result.recovered + result.failed > 0) logger.info(result, "transcode reconciliation");
  if (result.queued + result.recovered > 0) {
    const { wait } = await transcodeQueue().getJobCounts("wait");
    if ((wait ?? 0) > 0) await transcodeJobStarter().start("reconcile");
  }
  return result;
}
