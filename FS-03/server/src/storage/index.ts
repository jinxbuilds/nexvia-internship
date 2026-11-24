import { S3Client } from "@aws-sdk/client-s3";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { LocalDiskStorage } from "./local-disk.js";
import { S3Storage } from "./s3.js";
import type { StorageService } from "./storage.js";

function createStorage(): StorageService {
  if (env.STORAGE_DRIVER === "local") return new LocalDiskStorage(env.UPLOADS_DIR);
  // env.ts guarantees these are set when STORAGE_DRIVER=s3.
  const client = new S3Client({
    region: env.S3_REGION!,
    // Without this the SDK adds a checksum of an empty body to presigned PUT URLs,
    // which a browser upload of the real file can never match.
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  const { CLOUDFRONT_DOMAIN: domain, CLOUDFRONT_KEY_PAIR_ID: keyPairId, CLOUDFRONT_PRIVATE_KEY_BASE64: key } = env;
  return new S3Storage(client, {
    bucket: env.S3_BUCKET!,
    uploadUrlTtlSeconds: env.S3_UPLOAD_URL_TTL_SECONDS,
    cloudFront:
      domain && keyPairId && key
        ? {
            domain,
            keyPairId,
            privateKeyPem: Buffer.from(key, "base64").toString("utf8"),
            urlTtlSeconds: env.CLOUDFRONT_URL_TTL_SECONDS,
          }
        : undefined,
  });
}

/**
 * The API signs playback URLs, so with the S3 driver it refuses to start without the
 * CloudFront settings. (The transcoding worker runs without them.)
 */
export function requirePlaybackSigning(): void {
  if (env.STORAGE_DRIVER !== "s3") return;
  const missing = (["CLOUDFRONT_DOMAIN", "CLOUDFRONT_KEY_PAIR_ID", "CLOUDFRONT_PRIVATE_KEY_BASE64"] as const).filter((k) => !env[k]);
  if (missing.length > 0) {
    throw new Error(`Invalid environment configuration: ${missing.join(", ")} required when STORAGE_DRIVER=s3`);
  }
}

/** The active storage driver, chosen by STORAGE_DRIVER (local disk by default). */
export const storage: StorageService = createStorage();

/** The local-disk driver, or null when another driver is active. Only it can receive uploads through the API. */
export const localDisk: LocalDiskStorage | null = storage instanceof LocalDiskStorage ? storage : null;

/** Removes stored files after their database rows are gone; failures are logged, not thrown. */
export async function deleteStoredFiles(keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await storage.delete(key);
    } catch (err) {
      logger.error({ err, key }, "failed to delete stored file");
    }
  }
}

export type { SignedUrl, StorageService } from "./storage.js";
