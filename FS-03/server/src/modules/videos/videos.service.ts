import { randomUUID } from "node:crypto";
import { pipeline, Transform, type Readable, type TransformCallback } from "node:stream";
import { z } from "zod";
import { env } from "../../config/env.js";
import { assertEditable, findOwnedLesson, loadLessonForViewer } from "../../lib/course-access.js";
import { badRequest, conflict, notFound, payloadTooLarge, unsupportedMediaType } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { deleteStoredFiles, localDisk, storage } from "../../storage/index.js";
import { assetFileKeys, hlsPrefix, originalKey } from "../../storage/storage.js";
import {
  ALLOWED_VIDEO_TYPES,
  SIGNATURE_LENGTH,
  detectVideoType,
  extensionFor,
  type VideoMimeType,
} from "../../storage/video-signature.js";
import { logger } from "../../lib/logger.js";
import type { AuthUser } from "../../types/express.js";
import { queueTranscode } from "./transcode.service.js";

export const createUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum(ALLOWED_VIDEO_TYPES),
  sizeBytes: z.number().int().positive(),
});
export type CreateUploadInput = z.infer<typeof createUploadSchema>;

const assetSelect = {
  id: true,
  lessonId: true,
  driver: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
  uploadedAt: true,
  createdAt: true,
  durationSeconds: true,
  failureReason: true,
  readyAt: true,
} as const;

/** Statuses whose original file is stored; it plays until (and if) HLS is READY. */
export const PLAYABLE_STATUSES = ["UPLOADED", "PROCESSING", "READY", "FAILED"] as const;

/**
 * Step 1 of an upload: registers the asset and says where to send the bytes.
 * Uploading again replaces the lesson's previous video.
 */
export async function createUpload(lessonId: string, instructorId: string, input: CreateUploadInput) {
  const lesson = await findOwnedLesson(lessonId, instructorId);
  assertEditable(lesson.section.course);
  if (lesson.type !== "VIDEO") throw conflict("Videos can only be attached to video lessons", "NOT_A_VIDEO_LESSON");
  if (input.sizeBytes > env.MAX_VIDEO_BYTES) {
    throw payloadTooLarge(`Videos may be at most ${env.MAX_VIDEO_BYTES} bytes`);
  }

  const previous = await prisma.videoAsset.findUnique({ where: { lessonId }, select: { storageKey: true, hlsKeys: true } });
  const id = randomUUID();
  const asset = await prisma.$transaction(async (tx) => {
    if (previous) await tx.videoAsset.delete({ where: { lessonId } });
    return tx.videoAsset.create({
      data: {
        id,
        lessonId,
        driver: storage.driver,
        storageKey: originalKey(lessonId, id, extensionFor(input.mimeType)),
        originalName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
      },
      select: { ...assetSelect, storageKey: true },
    });
  });
  if (previous) await deleteStoredFiles(assetFileKeys(previous));

  const { storageKey, ...publicAsset } = asset;
  return { asset: publicAsset, upload: await storage.uploadTarget({ ...asset, storageKey }) };
}

/**
 * Passes bytes through while checking the container signature and enforcing the
 * declared size, so a mislabelled or oversized upload is rejected mid-stream.
 */
class UploadInspector extends Transform {
  private head = Buffer.alloc(0);
  private checked = false;
  bytes = 0;

  constructor(
    private readonly expectedType: VideoMimeType,
    private readonly maxBytes: number,
  ) {
    super();
  }

  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    this.bytes += chunk.length;
    if (this.bytes > this.maxBytes) return done(payloadTooLarge("The upload is larger than the declared size"));
    if (!this.checked) {
      this.head = Buffer.concat([this.head, chunk]).subarray(0, SIGNATURE_LENGTH);
      if (this.head.length >= SIGNATURE_LENGTH) {
        const error = this.verify();
        if (error) return done(error);
      }
    }
    done(null, chunk);
  }

  override _flush(done: TransformCallback) {
    done(this.checked ? null : this.verify());
  }

  private verify() {
    this.checked = true;
    const detected = detectVideoType(this.head);
    if (detected !== this.expectedType) {
      return unsupportedMediaType(`The file content is not a valid ${this.expectedType} video`);
    }
    return null;
  }
}

/** An instructor's own asset that is still waiting for its file, in a course that can be edited. */
async function findPendingAsset(assetId: string, instructorId: string) {
  const asset = await prisma.videoAsset.findFirst({
    where: { id: assetId, lesson: { section: { course: { instructorId } } } },
    include: { lesson: { include: { section: { include: { course: true } } } } },
  });
  if (!asset) throw notFound("Video");
  assertEditable(asset.lesson.section.course);
  if (asset.status !== "AWAITING_UPLOAD") throw conflict("This video has already been uploaded", "ALREADY_UPLOADED");
  return asset;
}

/** Step 2 (local driver only): receives the raw file bytes and marks the asset UPLOADED. */
export async function receiveContent(assetId: string, instructorId: string, contentType: string | undefined, body: Readable) {
  const asset = await findPendingAsset(assetId, instructorId);
  if (asset.driver !== "LOCAL" || !localDisk) {
    throw conflict("Upload this video directly to storage with the URL from the upload request", "DIRECT_UPLOAD_REQUIRED");
  }
  if (contentType?.split(";")[0]?.trim().toLowerCase() !== asset.mimeType) {
    throw unsupportedMediaType(`Send the file with Content-Type: ${asset.mimeType}`);
  }

  const inspector = new UploadInspector(asset.mimeType as VideoMimeType, asset.sizeBytes);
  // pipeline() (unlike .pipe()) forwards a client abort to the inspector, so the save fails cleanly.
  await localDisk.save(asset.storageKey, pipeline(body, inspector, () => {}));
  if (inspector.bytes !== asset.sizeBytes) {
    await localDisk.delete(asset.storageKey);
    throw badRequest(`Expected ${asset.sizeBytes} bytes but received ${inspector.bytes}`, undefined, "SIZE_MISMATCH");
  }

  return markUploaded(asset.id);
}

/**
 * Step 2 (S3 driver): after the browser has PUT the file straight to storage, checks
 * the stored object (exists, declared size, real video signature) and marks it UPLOADED.
 * A file that fails a check is deleted so it can be uploaded again.
 */
export async function completeUpload(assetId: string, instructorId: string) {
  const asset = await findPendingAsset(assetId, instructorId);
  if (asset.driver !== storage.driver) throw conflict("This video belongs to a different storage driver", "WRONG_STORAGE_DRIVER");

  const stored = await storage.stat(asset.storageKey);
  if (!stored) throw conflict("The file has not been uploaded to storage yet", "UPLOAD_NOT_FOUND");
  if (stored.sizeBytes !== asset.sizeBytes) {
    await storage.delete(asset.storageKey);
    throw badRequest(`Expected ${asset.sizeBytes} bytes but storage holds ${stored.sizeBytes}`, undefined, "SIZE_MISMATCH");
  }
  const detected = detectVideoType(await storage.readHead(asset.storageKey, SIGNATURE_LENGTH));
  if (detected !== asset.mimeType) {
    await storage.delete(asset.storageKey);
    throw unsupportedMediaType(`The file content is not a valid ${asset.mimeType} video`);
  }

  return markUploaded(asset.id);
}

/** The file is stored and checked: mark it UPLOADED and queue its transcode. */
async function markUploaded(assetId: string) {
  const asset = await prisma.videoAsset.update({
    where: { id: assetId },
    data: { status: "UPLOADED", uploadedAt: new Date() },
    select: assetSelect,
  });
  await queueTranscode(asset.id);
  return asset;
}

/**
 * Deletes assets that were registered but never confirmed (browser closed, upload
 * failed) along with any partial file. Returns how many were removed.
 */
export async function removeStaleUploads(olderThanMs = 24 * 60 * 60 * 1000, now = new Date()) {
  const where = { status: "AWAITING_UPLOAD" as const, createdAt: { lt: new Date(now.getTime() - olderThanMs) } };
  const stale = await prisma.videoAsset.findMany({ where, select: { id: true, storageKey: true } });
  let removed = 0;
  for (const asset of stale) {
    // Re-check the status in the delete so an upload confirmed in the meantime is kept.
    const { count } = await prisma.videoAsset.deleteMany({ where: { id: asset.id, status: "AWAITING_UPLOAD" } });
    if (count === 0) continue;
    await deleteStoredFiles([asset.storageKey]);
    removed += 1;
  }
  if (removed > 0) logger.info({ count: removed }, "removed stale video uploads");
  return removed;
}

/** The stored file behind a lesson's video, after the viewer's access is checked. */
export async function playableVideo(lessonId: string, user: AuthUser) {
  const { lesson } = await loadLessonForViewer(lessonId, user);
  if (lesson.type !== "VIDEO") throw notFound("Video");
  const asset = await prisma.videoAsset.findUnique({ where: { lessonId } });
  if (!asset || !(PLAYABLE_STATUSES as readonly string[]).includes(asset.status)) throw notFound("Video");
  // Rows written by another driver (for example before production switched to S3) have no file here.
  if (asset.driver !== storage.driver) throw notFound("Video");
  const signed = storage.playbackUrl(asset);
  if (signed) return { asset, signed, sizeBytes: asset.sizeBytes };
  const stored = await storage.stat(asset.storageKey);
  if (!stored) throw notFound("Video");
  return { asset, signed: null, sizeBytes: stored.sizeBytes };
}

const HLS_FILE = /^(?:master\.m3u8|(?:360p|720p)\/(?:index\.m3u8|seg_\d{3,5}\.ts))$/;

/**
 * One HLS file of a READY lesson video, for the local driver (S3 playback goes straight to
 * CloudFront). Access is checked on every request, as for the original.
 */
export async function localHlsFile(lessonId: string, user: AuthUser, file: string) {
  if (!localDisk || !HLS_FILE.test(file)) throw notFound("Video");
  const { lesson } = await loadLessonForViewer(lessonId, user);
  if (lesson.type !== "VIDEO") throw notFound("Video");
  const asset = await prisma.videoAsset.findUnique({ where: { lessonId } });
  if (!asset || asset.status !== "READY" || asset.driver !== "LOCAL") throw notFound("Video");
  const key = hlsPrefix(asset.lessonId, asset.id) + file;
  const stored = await localDisk.stat(key);
  if (!stored) throw notFound("Video");
  return {
    key,
    sizeBytes: stored.sizeBytes,
    contentType: file.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t",
  };
}
