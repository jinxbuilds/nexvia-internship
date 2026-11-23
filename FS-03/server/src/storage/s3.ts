import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl as signCloudFrontUrl } from "@aws-sdk/cloudfront-signer";
import { getSignedUrl as presignS3 } from "@aws-sdk/s3-request-presigner";
import { logger } from "../lib/logger.js";
import { assetPrefix, type StorageService, type StoredAsset, type UploadTarget } from "./storage.js";

export interface S3StorageConfig {
  bucket: string;
  /** Seconds a presigned upload URL stays valid (the upload must start within this time). */
  uploadUrlTtlSeconds: number;
  cloudFront: {
    domain: string;
    keyPairId: string;
    privateKeyPem: string;
    /** Seconds a signed playback URL stays valid. */
    urlTtlSeconds: number;
  };
}

/**
 * Videos in a private S3 bucket. The browser uploads with a presigned PUT and
 * plays through CloudFront signed URLs; the API never handles the bytes.
 */
export class S3Storage implements StorageService {
  readonly driver = "S3" as const;

  constructor(
    private readonly client: S3Client,
    private readonly config: S3StorageConfig,
    private readonly now: () => number = Date.now,
  ) {}

  async uploadTarget(asset: StoredAsset): Promise<UploadTarget> {
    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: asset.storageKey,
      ContentType: asset.mimeType,
      ContentLength: asset.sizeBytes,
    });
    // Signing Content-Type and Content-Length makes S3 refuse a body of another type or size.
    const url = await presignS3(this.client, command, {
      expiresIn: this.config.uploadUrlTtlSeconds,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
    return {
      method: "PUT",
      url,
      headers: { "Content-Type": asset.mimeType },
      completeUrl: `/api/instructor/videos/${asset.id}/complete`,
    };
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

  /**
   * A CloudFront URL with a custom policy covering the whole asset folder
   * (`videos/<lesson>/<asset>/*`), so the same Policy/Signature/Key-Pair-Id query
   * also authorises the HLS playlist and segments stored there later.
   */
  playbackUrl(asset: StoredAsset): { url: string; expiresAt: Date } {
    const { domain, keyPairId, privateKeyPem, urlTtlSeconds } = this.config.cloudFront;
    const expiresAt = new Date(this.now() + urlTtlSeconds * 1000);
    const resource = `https://${domain}/${assetPrefix(asset.lessonId, asset.id)}*`;
    const policy = JSON.stringify({
      Statement: [
        {
          Resource: resource,
          Condition: { DateLessThan: { "AWS:EpochTime": Math.floor(expiresAt.getTime() / 1000) } },
        },
      ],
    });
    const url = signCloudFrontUrl({
      url: `https://${domain}/${asset.storageKey}`,
      keyPairId,
      privateKey: privateKeyPem,
      policy,
    });
    return { url, expiresAt };
  }
}
