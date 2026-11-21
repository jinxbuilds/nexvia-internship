import { readdir, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";

export interface OrphanSweepResult {
  removedFiles: number;
  removedBytes: number;
  keptFiles: number;
}

/**
 * Deletes files under `rootDir` whose storage key (path relative to the root,
 * with "/" separators) is not in `referencedKeys`, then removes folders left
 * empty. Partial uploads (`*.part`) younger than `partGraceMs` are kept so an
 * upload in progress is not cut off. Local-disk storage only.
 */
export async function removeOrphanedFiles(
  rootDir: string,
  referencedKeys: Iterable<string>,
  { partGraceMs = 10 * 60 * 1000, now = Date.now() }: { partGraceMs?: number; now?: number } = {},
): Promise<OrphanSweepResult> {
  const keep = new Set(referencedKeys);
  const result: OrphanSweepResult = { removedFiles: 0, removedBytes: 0, keptFiles: 0 };
  const root = path.resolve(rootDir);

  async function sweep(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await sweep(full);
        // Succeeds only when the folder is now empty.
        if (full !== root) await rmdir(full).catch(() => undefined);
        continue;
      }
      if (!entry.isFile()) continue;
      const key = path.relative(root, full).split(path.sep).join("/");
      const info = await stat(full);
      const recentPart = entry.name.endsWith(".part") && now - info.mtimeMs < partGraceMs;
      if (keep.has(key) || recentPart) {
        result.keptFiles += 1;
        continue;
      }
      await rm(full, { force: true });
      result.removedFiles += 1;
      result.removedBytes += info.size;
    }
  }

  await sweep(root);
  return result;
}
