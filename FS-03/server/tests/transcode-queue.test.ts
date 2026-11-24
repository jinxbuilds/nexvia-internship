import { describe, expect, it } from "vitest";
import type { VideoStatus } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { reconcileTranscodes } from "../src/modules/videos/transcode.service.js";
import { enqueueTranscode, queueKeys, queueRedis, TRANSCODE_ATTEMPTS, transcodeQueue } from "../src/queue/transcode-queue.js";
import { addLesson, addSection, createCourse, registerUser, uploadVideo, type TestUser } from "./helpers.js";

async function videoLesson(instructor: TestUser) {
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  return addLesson(instructor, section.id, "VIDEO");
}

const waitingIds = async () => (await transcodeQueue().getJobs(["wait"])).map((j) => j.id).sort();

describe("transcode queue", () => {
  it("queues one transcode job when an upload is confirmed, on the list the KEDA scaler watches", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId } = await uploadVideo(instructor, lesson.id);

    const job = await transcodeQueue().getJob(assetId);
    expect(job?.data).toEqual({ assetId });
    expect(job?.opts).toMatchObject({ attempts: TRANSCODE_ATTEMPTS, backoff: { type: "exponential", delay: 30_000 } });

    // KEDA's redis scaler reads LLEN of this exact key.
    expect(queueKeys.wait()).toBe("fs03-test:transcode:wait");
    expect(await queueRedis().type(queueKeys.wait())).toBe("list");
    expect(await queueRedis().lrange(queueKeys.wait(), 0, -1)).toEqual([assetId]);
  });

  it("is idempotent per asset", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId } = await uploadVideo(instructor, lesson.id);
    await enqueueTranscode(assetId);
    await enqueueTranscode(assetId);
    expect(await transcodeQueue().getJobCounts("wait", "active", "delayed")).toEqual({ wait: 1, active: 0, delayed: 0 });
    expect(await queueRedis().llen(queueKeys.wait())).toBe(1);
  });

  it("reconciliation queues every asset still waiting for or in transcoding, and only those", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const statuses: VideoStatus[] = ["UPLOADED", "PROCESSING", "READY", "FAILED", "AWAITING_UPLOAD"];
    const ids: Record<string, string> = {};
    for (const status of statuses) {
      const lesson = await videoLesson(instructor);
      const { assetId } = await uploadVideo(instructor, lesson.id);
      // A recent start, so the PROCESSING one is not treated as abandoned.
      await prisma.videoAsset.update({ where: { id: assetId }, data: { status, processingStartedAt: new Date() } });
      ids[status] = assetId;
    }
    // As after a Redis restart: every job is gone.
    await transcodeQueue().obliterate({ force: true });

    const result = await reconcileTranscodes();
    expect(result).toEqual({ queued: 2, recovered: 0, failed: 0, locked: 0 });
    expect(await waitingIds()).toEqual([ids.UPLOADED, ids.PROCESSING].sort());

    // Running it again changes nothing.
    await reconcileTranscodes();
    expect(await transcodeQueue().getJobCounts("wait")).toEqual({ wait: 2 });
  });
});

describe("retrying a failed transcode", () => {
  async function failedVideo() {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId } = await uploadVideo(instructor, lesson.id);
    await transcodeQueue().obliterate({ force: true });
    await prisma.videoAsset.update({
      where: { id: assetId },
      data: { status: "FAILED", failureReason: "ffmpeg exited with code 1", transcodeAttempts: 3 },
    });
    return { instructor, assetId };
  }

  it("lets the owner queue a FAILED video again with fresh attempts", async () => {
    const { instructor, assetId } = await failedVideo();
    const res = await instructor.agent.post(`/api/instructor/videos/${assetId}/retry`);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ id: assetId, status: "UPLOADED", queued: true });
    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(row).toMatchObject({ status: "UPLOADED", failureReason: null, transcodeAttempts: 0 });
    expect(await waitingIds()).toEqual([assetId]);

    // Only a FAILED video can be retried.
    const again = await instructor.agent.post(`/api/instructor/videos/${assetId}/retry`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("NOT_FAILED");
  });

  it("hides other instructors' videos and refuses students", async () => {
    const { assetId } = await failedVideo();
    const other = await registerUser("INSTRUCTOR");
    expect((await other.agent.post(`/api/instructor/videos/${assetId}/retry`)).status).toBe(404);
    const student = await registerUser("STUDENT");
    expect((await student.agent.post(`/api/instructor/videos/${assetId}/retry`)).status).toBe(403);
    expect((await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } })).status).toBe("FAILED");
  });
});
