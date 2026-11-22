import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { logger } from "../lib/logger.js";
import { contentDisposition, type ApiPaths, type StorageService, type StoredObject, type UploadTarget } from "./storage.js";

export interface S3StorageConfig {
  bucket: string;
  /** Seconds a presigned upload URL stays valid (the upload must start within this time). */
  uploadUrlTtlSeconds: number;
  /** Seconds a presigned download URL stays valid. */
  downloadUrlTtlSeconds: number;
}

/**
 * Attachments in a private S3 bucket. The browser uploads with a presigned PUT
 * and downloads with a presigned GET; the API never handles the bytes.
 */
export class S3Storage implements StorageService {
  readonly driver = "S3" as const;

  constructor(
    private readonly client: S3Client,
    private readonly config: S3StorageConfig,
    private readonly now: () => number = Date.now,
  ) {}

  async uploadTarget(object: StoredObject, paths: ApiPaths): Promise<UploadTarget> {
    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: object.storageKey,
      ContentType: object.contentType,
      ContentLength: object.sizeBytes,
    });
    // Signing Content-Type and Content-Length makes S3 refuse a body of another type or size.
    const url = await getSignedUrl(this.client, command, {
      expiresIn: this.config.uploadUrlTtlSeconds,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
    return { method: "PUT", url, headers: { "Content-Type": object.contentType }, confirmUrl: paths.confirm };
  }

  async downloadUrl(object: StoredObject): Promise<{ url: string; expiresAt: Date }> {
    const expiresAt = new Date(this.now() + this.config.downloadUrlTtlSeconds * 1000);
    const command = new GetObjectCommand({
      Bucket: this.config.bucket,
      Key: object.storageKey,
      // S3 sends these response headers, so the browser saves the file instead of rendering it.
      ResponseContentDisposition: contentDisposition(object.fileName),
      ResponseContentType: object.contentType,
    });
    const url = await getSignedUrl(this.client, command, { expiresIn: this.config.downloadUrlTtlSeconds });
    return { url, expiresAt };
  }

  async stat(key: string): Promise<{ sizeBytes: number; contentType?: string } | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }));
      return { sizeBytes: head.ContentLength ?? 0, contentType: head.ContentType };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      if (status === 403) {
        // The app's IAM user has no s3:ListBucket (least privilege), so S3 answers a
        // HEAD for a missing key with 403 instead of 404.
        logger.warn({ key }, "S3 HEAD returned 403; treating the object as missing");
        return null;
      }
      throw err;
    }
  }

  async readHead(key: string, length: number): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key, Range: `bytes=0-${length - 1}` }),
    );
    if (!res.Body) return Buffer.alloc(0);
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }
}
