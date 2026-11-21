import { randomUUID } from "node:crypto";
import { pipeline, Transform, type Readable, type TransformCallback } from "node:stream";
import { z } from "zod";
import { env } from "../../config/env.js";
import { assertEditable, findOwnedLesson, loadLessonForViewer } from "../../lib/course-access.js";
import { badRequest, conflict, notFound, payloadTooLarge, unsupportedMediaType } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { deleteStoredFiles, storage } from "../../storage/index.js";
import {
  ALLOWED_VIDEO_TYPES,
  SIGNATURE_LENGTH,
  detectVideoType,
  extensionFor,
  type VideoMimeType,
} from "../../storage/video-signature.js";
import type { AuthUser } from "../../types/express.js";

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
} as const;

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

  const previous = await prisma.videoAsset.findUnique({ where: { lessonId }, select: { storageKey: true } });
  const id = randomUUID();
  const asset = await prisma.$transaction(async (tx) => {
    if (previous) await tx.videoAsset.delete({ where: { lessonId } });
    return tx.videoAsset.create({
      data: {
        id,
        lessonId,
        driver: storage.driver,
        storageKey: `videos/${lessonId}/${id}.${extensionFor(input.mimeType)}`,
        originalName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
      },
      select: assetSelect,
    });
  });
  if (previous) await deleteStoredFiles([previous.storageKey]);

  return { asset, upload: storage.uploadTarget(asset) };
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

/** Step 2 (local driver): receives the raw file bytes and marks the asset UPLOADED. */
export async function receiveContent(assetId: string, instructorId: string, contentType: string | undefined, body: Readable) {
  const asset = await prisma.videoAsset.findFirst({
    where: { id: assetId, lesson: { section: { course: { instructorId } } } },
    include: { lesson: { include: { section: { include: { course: true } } } } },
  });
  if (!asset) throw notFound("Video");
  assertEditable(asset.lesson.section.course);
  if (asset.status !== "AWAITING_UPLOAD") throw conflict("This video has already been uploaded", "ALREADY_UPLOADED");
  if (contentType?.split(";")[0]?.trim().toLowerCase() !== asset.mimeType) {
    throw unsupportedMediaType(`Send the file with Content-Type: ${asset.mimeType}`);
  }

  const inspector = new UploadInspector(asset.mimeType as VideoMimeType, asset.sizeBytes);
  // pipeline() (unlike .pipe()) forwards a client abort to the inspector, so the save fails cleanly.
  await storage.save(asset.storageKey, pipeline(body, inspector, () => {}));
  if (inspector.bytes !== asset.sizeBytes) {
    await storage.delete(asset.storageKey);
    throw badRequest(`Expected ${asset.sizeBytes} bytes but received ${inspector.bytes}`, undefined, "SIZE_MISMATCH");
  }

  return prisma.videoAsset.update({
    where: { id: asset.id },
    data: { status: "UPLOADED", uploadedAt: new Date() },
    select: assetSelect,
  });
}

/** The stored file behind a lesson's video, after the viewer's access is checked. */
export async function playableVideo(lessonId: string, user: AuthUser) {
  const { lesson } = await loadLessonForViewer(lessonId, user);
  if (lesson.type !== "VIDEO") throw notFound("Video");
  const asset = await prisma.videoAsset.findUnique({ where: { lessonId } });
  if (!asset || (asset.status !== "UPLOADED" && asset.status !== "READY")) throw notFound("Video");
  const stored = await storage.stat(asset.storageKey);
  if (!stored) throw notFound("Video");
  return { asset, sizeBytes: stored.sizeBytes };
}
