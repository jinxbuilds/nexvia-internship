import { mkdtemp, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { storage } from "../src/storage/index.js";
import { processTranscode, TranscodeError } from "../src/transcode/processor.js";
import { addLesson, addSection, createCourse, enroll, publishedCourse, registerUser, uploadVideo } from "./helpers.js";
import { binaries, quietLogger } from "./media.js";

/** fakeMp4() has a valid `ftyp` header (so the upload is accepted) but no playable content. */
async function brokenUpload() {
  const instructor = await registerUser("INSTRUCTOR");
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  const lesson = await addLesson(instructor, section.id, "VIDEO");
  const { assetId } = await uploadVideo(instructor, lesson.id);
  return { instructor, lessonId: lesson.id, assetId };
}

async function attempt(assetId: string, n: number, tmpRoot: string) {
  return processTranscode({ assetId, attempt: n, maxAttempts: 3 }, { storage, binaries, logger: quietLogger, tmpRoot });
}

describe("transcode failure path", () => {
  it("keeps the asset PROCESSING with the reason while attempts remain, then marks it FAILED", async () => {
    const { assetId } = await brokenUpload();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fs03-transcode-test-"));

    const first = await attempt(assetId, 1, tmpRoot).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(TranscodeError);
    expect((first as TranscodeError).final).toBe(false);
    let row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(row.status).toBe("PROCESSING");
    expect(row.transcodeAttempts).toBe(1);
    expect(row.failureReason).toMatch(/ffprobe exited with code \d+/);

    await expect(attempt(assetId, 2, tmpRoot)).rejects.toMatchObject({ final: false });
    const last = await attempt(assetId, 3, tmpRoot).catch((e: unknown) => e);
    expect((last as TranscodeError).final).toBe(true);
    row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(row).toMatchObject({ status: "FAILED", transcodeAttempts: 3, hlsMasterKey: null, hlsKeys: [] });
    expect(row.failureReason).toMatch(/ffprobe/);

    // Every attempt removed its temporary folder.
    expect(await readdir(tmpRoot)).toEqual([]);

    // A later delivery of the same job does nothing to a FAILED asset.
    expect(await attempt(assetId, 1, tmpRoot)).toEqual({ status: "SKIPPED", reason: "asset is FAILED" });
  });

  it("counts attempts across jobs, so a re-queued asset still stops after three in total", async () => {
    const { assetId } = await brokenUpload();
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "fs03-transcode-test-"));
    await prisma.videoAsset.update({ where: { id: assetId }, data: { transcodeAttempts: 2 } });
    // First attempt of a fresh BullMQ job, but the third for the asset.
    await expect(attempt(assetId, 1, tmpRoot)).rejects.toMatchObject({ final: true });
    expect((await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } })).status).toBe("FAILED");
  });

  it("keeps serving the original file to learners after a failure", async () => {
    const { course, lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    await prisma.videoAsset.update({ where: { lessonId: lessons.video }, data: { status: "FAILED", failureReason: "x" } });
    const res = await student.agent.get(`/api/lessons/${lessons.video}`);
    expect(res.body.video).toMatchObject({ status: "FAILED", streamUrl: `/api/lessons/${lessons.video}/video`, hlsUrl: null });
    expect((await student.agent.get(`/api/lessons/${lessons.video}/video`)).status).toBe(200);
  });
});
