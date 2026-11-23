import type { StorageDriver } from "../generated/prisma/client.js";

/** Inclusive byte range, as in an HTTP `Range: bytes=start-end` header. */
export interface ByteRange {
  start: number;
  end: number;
}

/** Where and how the browser sends a file's bytes, and how it then confirms the upload. */
export interface UploadTarget {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  /**
   * POST here after the bytes are sent, so the API can check the stored object.
   * Null when the PUT itself goes to the API and already confirms the upload (local driver).
   */
  completeUrl: string | null;
}

/** The fields of a VideoAsset a driver needs. */
export interface StoredAsset {
  id: string;
  lessonId: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Video storage, implemented by the local-disk driver (development and tests) and
 * the S3 driver (production: direct browser upload, CloudFront playback).
 */
export interface StorageService {
  readonly driver: StorageDriver;
  uploadTarget(asset: StoredAsset): Promise<UploadTarget>;
  /** Size (and type, if the driver knows it) of the stored object, or null if it does not exist. */
  stat(key: string): Promise<{ sizeBytes: number; contentType?: string } | null>;
  /** The first `length` bytes of the object (fewer if it is shorter). */
  readHead(key: string, length: number): Promise<Buffer>;
  /** Removes the object; succeeds if it does not exist. */
  delete(key: string): Promise<void>;
  /**
   * A short-lived URL the browser can play directly, or null when playback goes
   * through the API's own Range endpoint.
   */
  playbackUrl(asset: StoredAsset): { url: string; expiresAt: Date } | null;
}

/** Storage key for an asset's original file. Each asset gets its own folder (HLS output will sit beside it). */
export const originalKey = (lessonId: string, assetId: string, extension: string) =>
  `videos/${lessonId}/${assetId}/original.${extension}`;

/** The folder holding everything stored for one asset. */
export const assetPrefix = (lessonId: string, assetId: string) => `videos/${lessonId}/${assetId}/`;
