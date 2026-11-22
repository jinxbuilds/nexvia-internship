import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rename, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { HttpError } from "../lib/errors.js";
import type { ApiPaths, StorageService, StoredObject, UploadTarget } from "./storage.js";

/** Local download links are API URLs behind the normal session/tenant checks; this only sets `expiresAt`. */
const LOCAL_DOWNLOAD_TTL_MS = 60_000;

/**
 * Stores objects as files below `rootDir` (git-ignored `uploads/` by default), for
 * development and tests. The API itself receives the upload and serves the download.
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

  async uploadTarget(_object: StoredObject, paths: ApiPaths): Promise<UploadTarget> {
    // The API stores whatever bytes arrive and checks the type itself, so the
    // request is sent as opaque bytes (this also keeps express.json() away from .json files).
    return { method: "PUT", url: paths.content, headers: { "Content-Type": "application/octet-stream" }, confirmUrl: null };
  }

  async downloadUrl(_object: StoredObject, paths: ApiPaths) {
    return { url: paths.content, expiresAt: new Date(Date.now() + LOCAL_DOWNLOAD_TTL_MS) };
  }

  /** Writes the stream to `key`, refusing more than `maxBytes`. */
  async save(key: string, source: Readable, maxBytes: number): Promise<{ sizeBytes: number }> {
    const finalPath = this.pathFor(key);
    await mkdir(path.dirname(finalPath), { recursive: true });
    // Write to a unique temporary file first so a failed upload never leaves a half-written file.
    const partPath = `${finalPath}.${randomBytes(4).toString("hex")}.part`;
    let received = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, done) {
        received += chunk.length;
        if (received > maxBytes) done(new HttpError(400, "SIZE_MISMATCH", "The file is larger than declared"));
        else done(null, chunk);
      },
    });
    try {
      await pipeline(source, limit, createWriteStream(partPath));
      await rename(partPath, finalPath);
    } catch (err) {
      await rm(partPath, { force: true });
      throw err;
    }
    return { sizeBytes: received };
  }

  read(key: string): Readable {
    return createReadStream(this.pathFor(key));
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

  async delete(key: string): Promise<void> {
    const filePath = this.pathFor(key);
    await rm(filePath, { force: true });
    // Remove now-empty parent folders; rmdir fails (and is ignored) when anything remains.
    const root = path.resolve(this.rootDir);
    for (let dir = path.dirname(filePath); dir !== root && dir.startsWith(root + path.sep); dir = path.dirname(dir)) {
      if (!(await rmdir(dir).then(() => true, () => false))) break;
    }
  }
}
