import { verify } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  BUCKET,
  CLOUDFRONT_DOMAIN,
  KEY_PAIR_ID,
  PLAYBACK_TTL,
  UPLOAD_TTL,
  browserPut,
  cloudFrontKeys,
  fromCloudFrontBase64,
  keyOf,
  objects,
} from "./fake-s3.js";
import { addLesson, addSection, createCourse, enroll, fakeMp4, publishedCourse, registerUser, setDirectUploader, type TestUser } from "./helpers.js";

// Every module in this file sees the S3 driver (with an in-memory client) instead of local disk.
vi.mock("../src/storage/index.js", async () => {
  const { s3Storage } = await import("./fake-s3.js");
  return {
    storage: s3Storage,
    localDisk: null,
    deleteStoredFiles: async (keys: string[]) => {
      for (const key of keys) await s3Storage.delete(key);
    },
  };
});

beforeAll(() => setDirectUploader((target, file) => browserPut(target, file)));
afterAll(() => setDirectUploader(null));
beforeEach(() => objects.clear());

async function videoLesson(instructor: TestUser) {
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  return addLesson(instructor, section.id, "VIDEO");
}

async function register(instructor: TestUser, lessonId: string, sizeBytes: number, mimeType = "video/mp4") {
  const res = await instructor.agent.post(`/api/instructor/lessons/${lessonId}/video`).send({ fileName: "clip.mp4", mimeType, sizeBytes });
  expect(res.status).toBe(201);
  return res.body as { asset: { id: string }; upload: { method: string; url: string; headers: Record<string, string>; completeUrl: string } };
}

describe("S3 driver: presigned direct upload", () => {
  it("returns a presigned PUT that signs the content type and exact size", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { asset, upload } = await register(instructor, lesson.id, 4096);

    const url = new URL(upload.url);
    expect(url.host).toBe(`${BUCKET}.s3.ap-southeast-1.amazonaws.com`);
    expect(keyOf(upload.url)).toBe(`videos/${lesson.id}/${asset.id}/original.mp4`);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(url.searchParams.get("X-Amz-Expires")).toBe(String(UPLOAD_TTL));
    // No checksum the browser could not match.
    expect([...url.searchParams.keys()].some((k) => k.toLowerCase().includes("checksum"))).toBe(false);
    expect(upload).toMatchObject({ method: "PUT", headers: { "Content-Type": "video/mp4" }, completeUrl: `/api/instructor/videos/${asset.id}/complete` });

    const row = await prisma.videoAsset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(row).toMatchObject({ driver: "S3", status: "AWAITING_UPLOAD" });
  });

  it("refuses uploads through the API", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { asset } = await register(instructor, lesson.id, 4096);
    const res = await instructor.agent.put(`/api/instructor/videos/${asset.id}/content`).set("Content-Type", "video/mp4").send(fakeMp4());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DIRECT_UPLOAD_REQUIRED");
  });

  it("confirms only after checking the stored object", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const other = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const file = fakeMp4(4096);
    const { asset, upload } = await register(instructor, lesson.id, file.length);
    const key = keyOf(upload.url);
    const complete = (who = instructor) => who.agent.post(upload.completeUrl);

    // Nothing uploaded yet.
    const early = await complete();
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("UPLOAD_NOT_FOUND");

    // Wrong size in storage: deleted so it can be uploaded again.
    objects.set(key, { body: fakeMp4(1000), contentType: "video/mp4" });
    const short = await complete();
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe("SIZE_MISMATCH");
    expect(objects.has(key)).toBe(false);

    // Right size, but not a video.
    objects.set(key, { body: Buffer.alloc(file.length, 0x41), contentType: "video/mp4" });
    expect((await complete()).status).toBe(415);
    expect(objects.has(key)).toBe(false);

    // Another instructor cannot confirm it.
    await browserPut(upload, file);
    expect((await complete(other)).status).toBe(404);

    const ok = await complete();
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id: asset.id, status: "UPLOADED", sizeBytes: file.length });
    expect(ok.body.storageKey).toBeUndefined();
    expect((await complete()).status).toBe(409);
  });

  it("deletes the previous object when a video is replaced", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const first = await register(instructor, lesson.id, 4096);
    await browserPut(first.upload, fakeMp4(4096));
    expect((await instructor.agent.post(first.upload.completeUrl)).status).toBe(200);

    await register(instructor, lesson.id, 2048);
    expect(objects.has(keyOf(first.upload.url))).toBe(false);
  });
});

describe("S3 driver: CloudFront signed playback", () => {
  it("gives enrolled students, the owner and admins a signed URL for the asset folder", async () => {
    const { course, lessons, instructor, admin } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const asset = await prisma.videoAsset.findUniqueOrThrow({ where: { lessonId: lessons.video } });

    for (const user of [student, instructor, admin]) {
      const before = Date.now();
      const res = await user.agent.get(`/api/lessons/${lessons.video}`);
      expect(res.status).toBe(200);
      const { streamUrl, streamExpiresAt } = res.body.video as { streamUrl: string; streamExpiresAt: string };

      const url = new URL(streamUrl);
      expect(`${url.origin}${url.pathname}`).toBe(`https://${CLOUDFRONT_DOMAIN}/${asset.storageKey}`);
      expect(url.searchParams.get("Key-Pair-Id")).toBe(KEY_PAIR_ID);

      const policyJson = Buffer.from(fromCloudFrontBase64(url.searchParams.get("Policy")!), "base64");
      const policy = JSON.parse(policyJson.toString("utf8"));
      expect(policy.Statement[0].Resource).toBe(`https://${CLOUDFRONT_DOMAIN}/videos/${lessons.video}/${asset.id}/*`);
      const epoch = policy.Statement[0].Condition.DateLessThan["AWS:EpochTime"] as number;
      expect(epoch).toBeGreaterThanOrEqual(Math.floor(before / 1000) + PLAYBACK_TTL - 1);
      expect(epoch).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + PLAYBACK_TTL);
      expect(Math.floor(new Date(streamExpiresAt).getTime() / 1000)).toBe(epoch);

      // CloudFront checks an RSA-SHA1 signature of the policy against the key group's public key.
      const signature = Buffer.from(fromCloudFrontBase64(url.searchParams.get("Signature")!), "base64");
      expect(verify("RSA-SHA1", policyJson, cloudFrontKeys.publicKey, signature)).toBe(true);
      const tampered = Buffer.from(policyJson.toString("utf8").replace(String(epoch), String(epoch + 3600)));
      expect(verify("RSA-SHA1", tampered, cloudFrontKeys.publicKey, signature)).toBe(false);
    }
  });

  it("gives a student who is not enrolled no URL", async () => {
    const { lessons } = await publishedCourse();
    const outsider = await registerUser("STUDENT");
    const res = await outsider.agent.get(`/api/lessons/${lessons.video}`);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).not.toContain(CLOUDFRONT_DOMAIN);
    const stream = await outsider.agent.get(`/api/lessons/${lessons.video}/video`).redirects(0);
    expect(stream.status).toBe(403);
    expect(stream.headers.location).toBeUndefined();
  });

  it("redirects the API stream endpoint to a fresh signed URL", async () => {
    const { course, lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    const res = await student.agent.get(`/api/lessons/${lessons.video}/video`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const location = new URL(res.headers.location!);
    expect(location.host).toBe(CLOUDFRONT_DOMAIN);
    expect(location.pathname).toMatch(new RegExp(`^/videos/${lessons.video}/[0-9a-f-]+/original\\.mp4$`));
    expect([...location.searchParams.keys()].sort()).toEqual(["Key-Pair-Id", "Policy", "Signature"]);
    expect(location.searchParams.get("Key-Pair-Id")).toBe(KEY_PAIR_ID);
  });

  it("does not offer playback for a row written by the local driver", async () => {
    const { course, lessons } = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, course.id);
    await prisma.videoAsset.update({ where: { lessonId: lessons.video }, data: { driver: "LOCAL" } });
    const res = await student.agent.get(`/api/lessons/${lessons.video}`);
    expect(res.body.video).toMatchObject({ streamUrl: null, streamExpiresAt: null });
    expect((await student.agent.get(`/api/lessons/${lessons.video}/video`).redirects(0)).status).toBe(404);
  });
});
