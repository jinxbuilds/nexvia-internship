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
  playbackUrl(asset: StoredAsset): SignedUrl | null;
  /**
   * A short-lived URL of the asset's HLS master playlist whose signature also covers
   * every playlist and segment in the asset folder, or null when the API serves HLS itself.
   */
  hlsPlaybackUrl(asset: StoredAsset, masterKey: string): SignedUrl | null;
  /** Copies the object to a local file (used by the transcoding worker). */
  downloadToFile(key: string, filePath: string): Promise<void>;
  /** Stores an in-memory object under `key` (certificates). */
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  /** The whole object (small files only); throws if it does not exist. */
  getObject(key: string): Promise<Buffer>;
  /**
   * A short-lived URL that downloads the object as `fileName`, or null when the driver has no
   * direct URLs (the API then streams the file itself).
   */
  downloadUrl(key: string, options: { fileName: string; ttlSeconds: number }): Promise<SignedUrl | null>;
  /** Stores a local file under `key` (used by the transcoding worker). */
  uploadFile(key: string, filePath: string, options: { contentType: string; cacheControl?: string }): Promise<void>;
}

export interface SignedUrl {
  url: string;
  expiresAt: Date;
}

/** Storage key for an asset's original file. Each asset gets its own folder (HLS output will sit beside it). */
export const originalKey = (lessonId: string, assetId: string, extension: string) =>
  `videos/${lessonId}/${assetId}/original.${extension}`;

/** The folder holding everything stored for one asset. */
export const assetPrefix = (lessonId: string, assetId: string) => `videos/${lessonId}/${assetId}/`;

/** Folder of an asset's HLS output: master.m3u8 plus one sub-folder per rendition. */
export const hlsPrefix = (lessonId: string, assetId: string) => `${assetPrefix(lessonId, assetId)}hls/`;

/** Every stored file of an asset: the original and any HLS output. */
export const assetFileKeys = (asset: { storageKey: string; hlsKeys?: string[] | null }) => [
  asset.storageKey,
  ...(asset.hlsKeys ?? []),
];
