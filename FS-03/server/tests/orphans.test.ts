import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeOrphanedFiles } from "../src/storage/orphans.js";

let root: string;

async function put(key: string, bytes = 10) {
  const full = path.join(root, ...key.split("/"));
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, Buffer.alloc(bytes));
  return full;
}

async function listKeys(dir = root): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(`${path.relative(root, full).split(path.sep).join("/")}/`, ...(await listKeys(full)));
    else out.push(path.relative(root, full).split(path.sep).join("/"));
  }
  return out.sort();
}

describe("removeOrphanedFiles", () => {
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "fs03-orphans-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("deletes unreferenced files and empty folders, keeps referenced ones", async () => {
    await put("videos/lesson-a/asset-1.mp4", 100);
    await put("videos/lesson-a/asset-old.mp4", 40); // replaced upload
    await put("videos/lesson-b/asset-2.mp4", 60); // lesson deleted by an earlier seed

    const result = await removeOrphanedFiles(root, ["videos/lesson-a/asset-1.mp4"]);

    expect(result).toEqual({ removedFiles: 2, removedBytes: 100, keptFiles: 1 });
    expect(await listKeys()).toEqual(["videos/", "videos/lesson-a/", "videos/lesson-a/asset-1.mp4"]);
  });

  it("keeps a recent partial upload but removes a stale one", async () => {
    const now = Date.now();
    await put("videos/lesson-a/asset-1.mp4.abcd.part");
    const stale = await put("videos/lesson-b/asset-2.mp4.ef01.part");
    const old = new Date(now - 60 * 60 * 1000);
    await utimes(stale, old, old);

    const result = await removeOrphanedFiles(root, [], { now });

    expect(result.removedFiles).toBe(1);
    expect(await listKeys()).toEqual(["videos/", "videos/lesson-a/", "videos/lesson-a/asset-1.mp4.abcd.part"]);
  });

  it("does nothing when the uploads folder does not exist yet", async () => {
    const result = await removeOrphanedFiles(path.join(root, "missing"), []);
    expect(result).toEqual({ removedFiles: 0, removedBytes: 0, keptFiles: 0 });
  });
});
