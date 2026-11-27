import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, open, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ByteRange, StorageService, StoredAsset, UploadTarget } from "./storage.js";

/**
 * Stores objects as files below `rootDir` (git-ignored `uploads/` by default).
 * The API itself receives the upload (`save`) and serves playback (`read`).
 */
export class LocalDiskStorage implements StorageService {
  readonly driver = "LOCAL" as const;

  constructor(private readonly rootDir: string) {}

  /** Maps a storage key to a file path and refuses keys that escape the root. */
  private pathFor(key: string): string {
    const resolved = path.resolve(this.rootDir, key);
    if (!resolved.startsWith(path.resolve(this.rootDir) + path.sep)) {
      throw new Error(`Storage key escapes the storage root: ${key}`);
    }
    return resolved;
  }

  async uploadTarget(asset: StoredAsset): Promise<UploadTarget> {
    return {
      method: "PUT",
      url: `/api/instructor/videos/${asset.id}/content`,
      headers: { "Content-Type": asset.mimeType },
      completeUrl: null,
    };
  }

  playbackUrl(): null {
    return null;
  }

  /** Local HLS is served by the API (`/api/lessons/:id/hls/...`), which checks access per request. */
  hlsPlaybackUrl(): null {
    return null;
  }

  async downloadToFile(key: string, filePath: string): Promise<void> {
    await copyFile(this.pathFor(key), filePath);
  }

  async uploadFile(key: string, filePath: string): Promise<void> {
    const finalPath = this.pathFor(key);
    await mkdir(path.dirname(finalPath), { recursive: true });
    await copyFile(filePath, finalPath);
  }

  async putObject(key: string, body: Buffer): Promise<void> {
    const finalPath = this.pathFor(key);
    await mkdir(path.dirname(finalPath), { recursive: true });
    const partPath = `${finalPath}.${randomBytes(4).toString("hex")}.part`;
    await writeFile(partPath, body);
    await rename(partPath, finalPath);
  }

  async getObject(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  /** Local files are downloaded through the API (`/api/certificates/:id/file`). */
  async downloadUrl(): Promise<null> {
    return null;
  }

  async save(key: string, source: Readable): Promise<{ sizeBytes: number }> {
    const finalPath = this.pathFor(key);
    await mkdir(path.dirname(finalPath), { recursive: true });
    // Write to a unique temporary file first so a failed or concurrent upload
    // never leaves a half-written file under the real key.
    const partPath = `${finalPath}.${randomBytes(4).toString("hex")}.part`;
    try {
      await pipeline(source, createWriteStream(partPath));
      await rename(partPath, finalPath);
    } catch (err) {
      await rm(partPath, { force: true });
      throw err;
    }
    const { size } = await stat(finalPath);
    return { sizeBytes: size };
  }

  async stat(key: string): Promise<{ sizeBytes: number } | null> {
    try {
      const s = await stat(this.pathFor(key));
      return s.isFile() ? { sizeBytes: s.size } : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async readHead(key: string, length: number): Promise<Buffer> {
    const handle = await open(this.pathFor(key), "r");
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  read(key: string, range?: ByteRange): Readable {
    return createReadStream(this.pathFor(key), range ? { start: range.start, end: range.end } : undefined);
  }

  async delete(key: string): Promise<void> {
    const filePath = this.pathFor(key);
    await rm(filePath, { force: true });
    // Tidy up the asset and lesson folders once they are empty; rmdir fails (and is ignored) if anything remains.
    const root = path.resolve(this.rootDir);
    for (let dir = path.dirname(filePath); dir !== root && dir.startsWith(root + path.sep); dir = path.dirname(dir)) {
      if (!(await rmdir(dir).then(() => true, () => false))) break;
    }
  }
}
