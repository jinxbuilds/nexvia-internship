import type { Readable } from "node:stream";
import type { StorageDriver } from "../generated/prisma/client.js";

/** Inclusive byte range, as in an HTTP `Range: bytes=start-end` header. */
export interface ByteRange {
  start: number;
  end: number;
}

/** Where and how the browser sends a file's bytes. */
export interface UploadTarget {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
}

/**
 * Video storage. P0 ships the local-disk driver, where the API itself receives
 * the upload (`save`) and serves playback (`read`). The P1 S3 driver will return
 * a presigned S3 URL from `uploadTarget` (the browser uploads directly, so `save`
 * is not used) and playback moves to CloudFront-served HLS.
 */
export interface StorageService {
  readonly driver: StorageDriver;
  uploadTarget(asset: { id: string; mimeType: string }): UploadTarget;
  /** Stores a stream under `key`, replacing any existing object. */
  save(key: string, source: Readable): Promise<{ sizeBytes: number }>;
  /** Size of the stored object, or null if it does not exist. */
  stat(key: string): Promise<{ sizeBytes: number } | null>;
  read(key: string, range?: ByteRange): Readable;
  /** Removes the object; succeeds if it does not exist. */
  delete(key: string): Promise<void>;
}
