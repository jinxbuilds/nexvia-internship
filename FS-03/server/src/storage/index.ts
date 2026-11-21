import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { LocalDiskStorage } from "./local-disk.js";
import type { StorageService } from "./storage.js";

/** The active storage driver. P0: local disk only (S3 + CloudFront arrives in P1). */
export const storage: StorageService = new LocalDiskStorage(env.UPLOADS_DIR);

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

export type { StorageService } from "./storage.js";
