import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { storage } from "../src/storage/index.js";
import { processTranscode } from "../src/transcode/processor.js";
import { addLesson, addSection, createCourse, registerUser, uploadVideo, type TestUser } from "./helpers.js";
import { binaries, makeClip, probeStreams, quietLogger } from "./media.js";

// Runs the real FFmpeg/ffprobe (FFMPEG_PATH / FFPROBE_PATH, default: on PATH).

const exists = (file: string) => access(file).then(() => true, () => false);
const diskPath = (key: string) => path.join(env.UPLOADS_DIR, key);

async function videoLesson(instructor: TestUser) {
  const course = await createCourse(instructor);
  const section = await addSection(instructor, course.id);
  return addLesson(instructor, section.id, "VIDEO");
}

async function transcodeUpload(instructor: TestUser, lessonId: string, body: Buffer) {
  const { assetId } = await uploadVideo(instructor, lessonId, body);
  const outcome = await processTranscode({ assetId, attempt: 1, maxAttempts: 3 }, { storage, binaries, logger: quietLogger });
  return { assetId, outcome };
}

let hdClip: Buffer;
let silentClip: Buffer;
beforeAll(async () => {
  hdClip = (await makeClip({ width: 1280, height: 720, seconds: 8, audio: true })).body;
  silentClip = (await makeClip({ width: 640, height: 360, seconds: 4, audio: false })).body;
}, 60_000);

describe("FFmpeg HLS transcoding (integration)", () => {
  it("turns a 720p upload into a 360p + 720p HLS ladder with 6-second segments", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId, outcome } = await transcodeUpload(instructor, lesson.id, hdClip);
    expect(outcome.status).toBe("READY");

    const asset = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    const prefix = `videos/${lesson.id}/${assetId}/hls/`;
    expect(asset).toMatchObject({ status: "READY", hlsMasterKey: `${prefix}master.m3u8`, failureReason: null, transcodeAttempts: 1 });
    expect(asset.readyAt).toBeInstanceOf(Date);
    expect(asset.durationSeconds).toBeCloseTo(8, 0);
    // The lesson had no duration, so the probed one was filled in.
    expect((await prisma.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).durationSeconds).toBe(8);

    // Master playlist: one variant per rendition, H.264 + AAC.
    const master = await readFile(diskPath(asset.hlsMasterKey!), "utf8");
    const variants = [...master.matchAll(/#EXT-X-STREAM-INF:(.+)\n(.+)/g)].map((m) => ({ attrs: m[1]!, uri: m[2]!.trim() }));
    expect(variants.map((v) => v.uri)).toEqual(["360p/index.m3u8", "720p/index.m3u8"]);
    expect(variants[0]!.attrs).toContain("RESOLUTION=640x360");
    expect(variants[1]!.attrs).toContain("RESOLUTION=1280x720");
    for (const v of variants) expect(v.attrs).toMatch(/CODECS="avc1\.[0-9a-f]+,mp4a\.40\.2"/);

    const expectedKeys = [`${prefix}master.m3u8`];
    for (const name of ["360p", "720p"]) {
      const playlist = await readFile(diskPath(`${prefix}${name}/index.m3u8`), "utf8");
      expect(playlist).toContain("#EXT-X-PLAYLIST-TYPE:VOD");
      expect(playlist).toContain("#EXT-X-ENDLIST");
      expect(Number(/#EXT-X-TARGETDURATION:(\d+)/.exec(playlist)?.[1])).toBeLessThanOrEqual(7);
      const durations = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]));
      expect(durations).toEqual([6, 2]);
      const segments = [...playlist.matchAll(/^(seg_\d{3}\.ts)$/gm)].map((m) => m[1]!);
      expect(segments).toEqual(["seg_000.ts", "seg_001.ts"]);
      for (const seg of segments) expect(await exists(diskPath(`${prefix}${name}/${seg}`))).toBe(true);
      expectedKeys.push(`${prefix}${name}/index.m3u8`, ...segments.map((s) => `${prefix}${name}/${s}`));
    }
    expect([...asset.hlsKeys].sort()).toEqual(expectedKeys.sort());

    // The segments really are H.264 video + AAC audio at the rendition's size.
    const streams = await probeStreams(diskPath(`${prefix}720p/seg_000.ts`));
    expect(streams.find((s) => s.codec_type === "video")).toMatchObject({ codec_name: "h264", width: 1280, height: 720 });
    expect(streams.find((s) => s.codec_type === "audio")).toMatchObject({ codec_name: "aac" });

    const renditions = asset.renditions as { name: string; bytes: number; segments: number; bandwidth: number }[];
    expect(renditions.map((r) => [r.name, r.segments])).toEqual([["360p", 2], ["720p", 2]]);
    for (const r of renditions) expect(r.bytes).toBeGreaterThan(0);
    expect(renditions[1]!.bytes).toBeGreaterThan(renditions[0]!.bytes);
  });

  it("does not upscale: a silent 360p source gets one rendition without audio", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId } = await transcodeUpload(instructor, lesson.id, silentClip);
    const asset = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    const master = await readFile(diskPath(asset.hlsMasterKey!), "utf8");
    expect(master.match(/#EXT-X-STREAM-INF/g)).toHaveLength(1);
    expect(master).toContain("RESOLUTION=640x360");
    expect(master).not.toContain("mp4a");
    const streams = await probeStreams(diskPath(asset.hlsKeys.find((k) => k.endsWith("seg_000.ts"))!));
    expect(streams.map((s) => s.codec_type)).toEqual(["video"]);
  });

  it("serves the local HLS files to viewers with access and offers them in the lesson payload", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    await transcodeUpload(instructor, lesson.id, silentClip);

    const payload = await instructor.agent.get(`/api/lessons/${lesson.id}`);
    expect(payload.body.video).toMatchObject({ status: "READY", hlsUrl: `/api/lessons/${lesson.id}/hls/master.m3u8` });

    const master = await instructor.agent.get(`/api/lessons/${lesson.id}/hls/master.m3u8`);
    expect(master.status).toBe(200);
    expect(master.headers["content-type"]).toContain("application/vnd.apple.mpegurl");
    const segment = await instructor.agent.get(`/api/lessons/${lesson.id}/hls/360p/seg_000.ts`).buffer(true);
    expect(segment.status).toBe(200);
    expect(segment.headers["content-type"]).toBe("video/mp2t");

    for (const bad of ["original.mp4", "360p/..%2Foriginal.mp4", "1080p/index.m3u8", "360p/seg_9.ts"]) {
      expect((await instructor.agent.get(`/api/lessons/${lesson.id}/hls/${bad}`)).status, bad).toBe(404);
    }
    // The course is an unpublished draft, which students cannot see at all.
    const outsider = await registerUser("STUDENT");
    expect((await outsider.agent.get(`/api/lessons/${lesson.id}/hls/master.m3u8`)).status).toBe(404);
  });

  it("deletes the HLS output when the video is replaced", async () => {
    const instructor = await registerUser("INSTRUCTOR");
    const lesson = await videoLesson(instructor);
    const { assetId } = await transcodeUpload(instructor, lesson.id, silentClip);
    const { hlsKeys } = await prisma.videoAsset.findUniqueOrThrow({ where: { id: assetId } });
    expect(hlsKeys.length).toBeGreaterThan(0);

    await uploadVideo(instructor, lesson.id, silentClip);
    for (const key of hlsKeys) expect(await exists(diskPath(key)), key).toBe(false);
  });
});
