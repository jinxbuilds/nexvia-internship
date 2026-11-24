import type request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { removeStaleUploads } from "../src/modules/videos/videos.service.js";
import { storage } from "../src/storage/index.js";
import { parseRange } from "../src/storage/range.js";
import { detectVideoType } from "../src/storage/video-signature.js";
import { addLesson, addSection, createCourse, enroll, fakeMp4, publishedCourse, registerUser, uploadVideo, type TestUser } from "./helpers.js";

/** Buffers a binary response body so its bytes can be compared. */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  // Supertest hands the parser the raw response stream.
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  stream.on("end", () => cb(null, Buffer.concat(chunks)));
};

async function videoLesson(instructor: TestUser) {
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  return addLesson(instructor, section.id, "VIDEO");
}

describe("range parsing", () => {
  it("handles the single-range forms", () => {
    expect(parseRange(undefined, 100)).toEqual({ kind: "full" });
    expect(parseRange("bytes=0-9", 100)).toEqual({ kind: "partial", range: { start: 0, end: 9 } });
    expect(parseRange("bytes=90-", 100)).toEqual({ kind: "partial", range: { start: 90, end: 99 } });
    expect(parseRange("bytes=-10", 100)).toEqual({ kind: "partial", range: { start: 90, end: 99 } });
    expect(parseRange("bytes=50-500", 100)).toEqual({ kind: "partial", range: { start: 50, end: 99 } });
    expect(parseRange("bytes=100-", 100)).toEqual({ kind: "unsatisfiable" });
    expect(parseRange("bytes=0-1,5-6", 100)).toEqual({ kind: "full" });
    expect(parseRange("items=0-1", 100)).toEqual({ kind: "full" });
  });

  it("detects MP4 and WebM signatures", () => {
    expect(detectVideoType(fakeMp4(32))).toBe("video/mp4");
    expect(detectVideoType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("video/webm");
    expect(detectVideoType(Buffer.from("not a video at all"))).toBeNull();
  });
});

describe("video upload (local disk driver)", () => {
  it("stores the file and marks the asset UPLOADED (not READY)", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId, file } = await uploadVideo(instructor, lesson.id);

    const asset = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(asset).toMatchObject({ status: "UPLOADED", driver: "LOCAL", sizeBytes: file.length, mimeType: "video/mp4" });
    expect(await storage.stat(asset.storageKey)).toEqual({ sizeBytes: file.length });
  });

  it("returns an upload target, then refuses a second upload to the same asset", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const file = fakeMp4();
    const created = await instructor.agent
      .post(`/api/instructor/lessons/${lesson.id}/video`)
      .send({ fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: file.length });
    expect(created.body.asset.status).toBe("AWAITING_UPLOAD");
    expect(created.body.upload).toEqual({
      method: "PUT",
      url: `/api/instructor/videos/${created.body.asset.id}/content`,
      headers: { "Content-Type": "video/mp4" },
      completeUrl: null,
    });
    const url = created.body.upload.url;
    expect((await instructor.agent.put(url).set("Content-Type", "video/mp4").send(file)).status).toBe(200);
    expect((await instructor.agent.put(url).set("Content-Type", "video/mp4").send(file)).status).toBe(409);
  });

  it("rejects content that is not really a video, and a wrong Content-Type", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const fake = Buffer.from("#!/bin/sh\necho definitely not a video\n".padEnd(200, "x"));
    const created = await instructor.agent
      .post(`/api/instructor/lessons/${lesson.id}/video`)
      .send({ fileName: "evil.mp4", mimeType: "video/mp4", sizeBytes: fake.length });
    const url = created.body.upload.url;

    expect((await instructor.agent.put(url).set("Content-Type", "video/webm").send(fake)).status).toBe(415);
    const res = await instructor.agent.put(url).set("Content-Type", "video/mp4").send(fake);
    expect(res.status).toBe(415);
    const asset = await prisma.videoAsset.findUniqueOrThrow({ where: { id: created.body.asset.id } });
    expect(asset.status).toBe("AWAITING_UPLOAD");
    expect(await storage.stat(asset.storageKey)).toBeNull();
  });

  it("rejects a body larger or smaller than declared", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const start = (size: number) =>
      instructor.agent.post(`/api/instructor/lessons/${lesson.id}/video`).send({ fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: size });

    const tooBig = await start(1000);
    expect((await instructor.agent.put(tooBig.body.upload.url).set("Content-Type", "video/mp4").send(fakeMp4(2000))).status).toBe(413);
    const tooSmall = await start(1000);
    expect((await instructor.agent.put(tooSmall.body.upload.url).set("Content-Type", "video/mp4").send(fakeMp4(500))).status).toBe(400);
  });

  it("rejects unsupported types, oversize declarations and non-video lessons", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const post = (lessonId: string, body: object) => instructor.agent.post(`/api/instructor/lessons/${lessonId}/video`).send(body);
    expect((await post(lesson.id, { fileName: "a.avi", mimeType: "video/x-msvideo", sizeBytes: 10 })).status).toBe(400);
    expect((await post(lesson.id, { fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: 3_000_000_000 })).status).toBe(413);

    const course = await createCourse(instructor);
    const section = await addSection(instructor, course.id);
    const text = await addLesson(instructor, section.id, "TEXT");
    expect((await post(text.id, { fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: 10 })).status).toBe(409);
  });

  it("replaces the previous video and deletes its file", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const first = await uploadVideo(instructor, lesson.id);
    const firstKey = (await prisma.videoAsset.findUniqueOrThrow({ where: { id: first.assetId } })).storageKey;
    await uploadVideo(instructor, lesson.id, fakeMp4(8192));

    expect(await prisma.videoAsset.count({ where: { lessonId: lesson.id } })).toBe(1);
    expect(await storage.stat(firstKey)).toBeNull();
  });

  it("only accepts uploads from the lesson's instructor", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const other = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const file = fakeMp4();
    const created = await instructor.agent
      .post(`/api/instructor/lessons/${lesson.id}/video`)
      .send({ fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: file.length });
    expect((await other.agent.put(created.body.upload.url).set("Content-Type", "video/mp4").send(file)).status).toBe(404);
  });
});

describe("video storage layout and clean-up", () => {
  it("stores each asset in its own folder and has nothing to confirm with the local driver", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId } = await uploadVideo(instructor, lesson.id);
    const asset = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(asset.storageKey).toBe(`videos/${lesson.id}/${assetId}/original.mp4`);
    // The local PUT already confirmed the upload.
    const again = await instructor.agent.post(`/api/instructor/videos/${assetId}/complete`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_UPLOADED");
  });

  it("removes uploads that were never confirmed after the cut-off, and keeps the rest", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const pendingLesson = await videoLesson(instructor);
    const freshLesson = await videoLesson(instructor);
    const doneLesson = await videoLesson(instructor);
    const register = (lessonId: string) =>
      instructor.agent.post(`/api/instructor/lessons/${lessonId}/video`).send({ fileName: "a.mp4", mimeType: "video/mp4", sizeBytes: 100 });
    const stale = (await register(pendingLesson.id)).body.asset.id as string;
    const fresh = (await register(freshLesson.id)).body.asset.id as string;
    const { assetId: done } = await uploadVideo(instructor, doneLesson.id);
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await prisma.videoAsset.updateMany({ where: { id: { in: [stale, done] } }, data: { createdAt: old } });

    expect(await removeStaleUploads()).toBe(1);
    const left = await prisma.videoAsset.findMany({ select: { id: true } });
    expect(left.map((a) => a.id).sort()).toEqual([fresh, done].sort());
  });
});

describe("video playback with HTTP Range", () => {
  it("serves the whole file and byte ranges to an enrolled student", async () => {
    const { course, lessons, videoFile } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const url = `/api/lessons/${lessons.video}/video`;

    const full = await student.agent.get(url).buffer(true).parse(binary);
    expect(full.status).toBe(200);
    expect(full.headers["accept-ranges"]).toBe("bytes");
    expect(full.headers["content-type"]).toBe("video/mp4");
    expect(Number(full.headers["content-length"])).toBe(videoFile.length);
    expect(Buffer.compare(full.body, videoFile)).toBe(0);

    const part = await student.agent.get(url).set("Range", "bytes=100-199").buffer(true).parse(binary);
    expect(part.status).toBe(206);
    expect(part.headers["content-range"]).toBe(`bytes 100-199/${videoFile.length}`);
    expect(part.headers["content-length"]).toBe("100");
    expect(Buffer.compare(part.body, videoFile.subarray(100, 200))).toBe(0);

    const tail = await student.agent.get(url).set("Range", "bytes=-16").buffer(true).parse(binary);
    expect(tail.status).toBe(206);
    expect(Buffer.compare(tail.body, videoFile.subarray(videoFile.length - 16))).toBe(0);

    const bad = await student.agent.get(url).set("Range", `bytes=${videoFile.length}-`);
    expect(bad.status).toBe(416);
    expect(bad.headers["content-range"]).toBe(`bytes */${videoFile.length}`);
  });

  it("404s when the lesson has no playable video", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    expect((await instructor.agent.get(`/api/lessons/${lesson.id}/video`)).status).toBe(404);
    const detail = await instructor.agent.get(`/api/lessons/${lesson.id}`);
    expect(detail.body.video).toEqual({ status: null, mimeType: null, streamUrl: null, streamExpiresAt: null, hlsUrl: null });
  });
});
