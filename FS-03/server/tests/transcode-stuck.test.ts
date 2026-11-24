import { Worker } from "bullmq";
import { afterEach, describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { ABANDONED_REASON, reconcileTranscodes } from "../src/modules/videos/transcode.service.js";
import { queueKeys, queueRedis, TRANSCODE_QUEUE, transcodeQueue, workerConnection } from "../src/queue/transcode-queue.js";
import { addLesson, addSection, createCourse, registerUser, uploadVideo } from "./helpers.js";

const HOUR = 60 * 60 * 1000;
const workers: Worker[] = [];
afterEach(async () => {
  for (const w of workers.splice(0)) await w.close(true);
});

/**
 * An asset whose job a worker took (job in `active`, asset PROCESSING since `startedAgo`).
 * With `workerDied`, the lock is deleted the way it expires when a replica is killed.
 */
async function takenJob({ startedAgo, attempts, workerDied }: { startedAgo: number; attempts: number; workerDied: boolean }) {
  const instructor = await registerUser("INSTRUCTOR");
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  const lesson = await addLesson(instructor, section.id, "VIDEO");
  const { assetId } = await uploadVideo(instructor, lesson.id);

  // A worker without a processor: getNextJob moves the job to `active` and takes its lock.
  const worker = new Worker(TRANSCODE_QUEUE, null, { connection: workerConnection(), prefix: env.QUEUE_PREFIX, autorun: false });
  workers.push(worker);
  const job = await worker.getNextJob("test-token", { block: false });
  expect(job?.id).toBe(assetId);
  await prisma.videoAsset.update({
    where: { id: assetId },
    data: { status: "PROCESSING", transcodeAttempts: attempts, processingStartedAt: new Date(Date.now() - startedAgo) },
  });
  if (workerDied) await queueRedis().del(queueKeys.lock(assetId));
  return assetId;
}

describe("recovering transcodes abandoned by a dead worker", () => {
  it("removes the orphaned active job and queues the asset again while attempts remain", async () => {
    const assetId = await takenJob({ startedAgo: 2 * HOUR, attempts: 1, workerDied: true });
    // Re-adding alone would be a no-op: the job id still exists in `active`.
    expect(await transcodeQueue().getJobCounts("wait", "active")).toEqual({ wait: 0, active: 1 });

    const result = await reconcileTranscodes();
    expect(result).toEqual({ queued: 0, recovered: 1, failed: 0, locked: 0 });
    expect(await transcodeQueue().getJobCounts("wait", "active")).toEqual({ wait: 1, active: 0 });
    expect(await queueRedis().lrange(queueKeys.wait(), 0, -1)).toEqual([assetId]);
    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(row).toMatchObject({ status: "UPLOADED", transcodeAttempts: 1 });
  });

  it("marks the asset FAILED with a reason when its attempts are used up", async () => {
    const assetId = await takenJob({ startedAgo: 2 * HOUR, attempts: 3, workerDied: true });
    const result = await reconcileTranscodes();
    expect(result).toEqual({ queued: 0, recovered: 0, failed: 1, locked: 0 });
    expect(await transcodeQueue().getJobCounts("wait", "active")).toEqual({ wait: 0, active: 0 });
    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(row).toMatchObject({ status: "FAILED", failureReason: ABANDONED_REASON });
  });

  it("leaves a long-running job alone while its worker still holds the lock", async () => {
    const assetId = await takenJob({ startedAgo: 2 * HOUR, attempts: 1, workerDied: false });
    const result = await reconcileTranscodes();
    expect(result).toEqual({ queued: 0, recovered: 0, failed: 0, locked: 1 });
    expect(await transcodeQueue().getJobCounts("wait", "active")).toEqual({ wait: 0, active: 1 });
    expect((await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } })).status).toBe("PROCESSING");
  });

  it("does not treat a recent PROCESSING asset as abandoned", async () => {
    const assetId = await takenJob({ startedAgo: 5 * 60 * 1000, attempts: 1, workerDied: true });
    await reconcileTranscodes();
    // Still the original job in `active` (re-adding the same id is a no-op), asset untouched.
    expect(await transcodeQueue().getJobCounts("wait", "active")).toEqual({ wait: 0, active: 1 });
    expect((await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } })).status).toBe("PROCESSING");
  });
});
