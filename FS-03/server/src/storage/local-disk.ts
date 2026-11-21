import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ByteRange, StorageService, UploadTarget } from "./storage.js";

/** Stores objects as files below `rootDir` (git-ignored `uploads/` by default). */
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

  uploadTarget(asset: { id: string; mimeType: string }): UploadTarget {
    return {
      method: "PUT",
      url: `/api/instructor/videos/${asset.id}/content`,
      headers: { "Content-Type": asset.mimeType },
    };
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

  read(key: string, range?: ByteRange): Readable {
    return createReadStream(this.pathFor(key), range ? { start: range.start, end: range.end } : undefined);
  }

  async delete(key: string): Promise<void> {
    const filePath = this.pathFor(key);
    await rm(filePath, { force: true });
    // Tidy up the per-lesson folder once it is empty; keep it if anything remains.
    await rmdir(path.dirname(filePath)).catch(() => undefined);
  }
}
