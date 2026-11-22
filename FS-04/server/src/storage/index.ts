import { S3Client } from "@aws-sdk/client-s3";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { LocalDiskStorage } from "./local-disk.js";
import { S3Storage } from "./s3.js";
import type { StorageService } from "./storage.js";

function createStorage(): StorageService {
  if (env.STORAGE_DRIVER === "local") return new LocalDiskStorage(env.UPLOADS_DIR);
  // env.ts guarantees these are set when STORAGE_DRIVER=s3. Credentials come from
  // AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY through the SDK's default provider chain.
  const client = new S3Client({
    region: env.S3_REGION!,
    // Without this the SDK adds a checksum of an empty body to presigned PUT URLs,
    // which a browser upload of the real file can never match.
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  return new S3Storage(client, {
    bucket: env.S3_BUCKET!,
    uploadUrlTtlSeconds: env.S3_UPLOAD_URL_TTL_SECONDS,
    downloadUrlTtlSeconds: env.S3_DOWNLOAD_URL_TTL_SECONDS,
  });
}

/** The active storage driver, chosen by STORAGE_DRIVER (local disk by default). */
export const storage: StorageService = createStorage();

/** The local-disk driver, or null when another driver is active. Only it receives bytes through the API. */
export const localDisk: LocalDiskStorage | null = storage instanceof LocalDiskStorage ? storage : null;

/** Removes stored objects after their database rows are gone; failures are logged, not thrown. */
export async function deleteStoredFiles(keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await storage.delete(key);
    } catch (err) {
      logger.error({ err, key }, "failed to delete stored attachment");
    }
  }
}

export type { StorageService } from "./storage.js";
