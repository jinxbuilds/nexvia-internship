import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Logger } from "pino";
import { prisma } from "../lib/prisma.js";
import { transition } from "../modules/videos/transcode-state.js";
import { TRANSCODE_ATTEMPTS } from "../queue/transcode-queue.js";
import { hlsPrefix, type StorageService } from "../storage/storage.js";
import { MASTER_PLAYLIST, probe, transcodeToHls, type Binaries } from "./ffmpeg.js";

export interface ProcessorDeps {
  storage: StorageService;
  binaries: Binaries;
  logger: Logger;
  /** Parent folder for the per-job temporary folder (default: the OS temp folder). */
  tmpRoot?: string;
}

export interface TranscodeAttempt {
  assetId: string;
  /** 1-based attempt number of this BullMQ job. */
  attempt: number;
  /** Attempts this BullMQ job is allowed. */
  maxAttempts: number;
}

export interface RenditionInfo {
  name: string;
  width: number;
  height: number;
  bandwidth: number;
  bytes: number;
  segments: number;
}

export type TranscodeOutcome =
  | { status: "READY"; renditions: RenditionInfo[]; durationSeconds: number; timingsMs: Record<string, number> }
  | { status: "SKIPPED"; reason: string };

/** A failed attempt. `final` means no further attempt will be made (the asset is FAILED). */
export class TranscodeError extends Error {
  constructor(
    message: string,
    readonly final: boolean,
  ) {
    super(message);
  }
}

const IMMUTABLE = "public, max-age=31536000, immutable";

function contentTypeOf(file: string): string {
  if (file.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
  if (file.endsWith(".ts")) return "video/mp2t";
  throw new Error(`Unexpected HLS output file: ${file}`);
}

/** Reads BANDWIDTH and RESOLUTION per variant from the master playlist FFmpeg wrote. */
async function readMaster(file: string) {
  const lines = (await readFile(file, "utf8")).split(/\r?\n/);
  const variants = new Map<string, { bandwidth: number; width: number; height: number }>();
  lines.forEach((line, i) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) return;
    const uri = lines[i + 1]?.trim() ?? "";
    const bandwidth = Number(/BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0);
    const [, w, h] = /RESOLUTION=(\d+)x(\d+)/.exec(line) ?? [];
    variants.set(uri.split("/")[0]!, { bandwidth, width: Number(w ?? 0), height: Number(h ?? 0) });
  });
  return variants;
}

async function uploadAll(storage: StorageService, files: { key: string; path: string }[], uploaded: string[], concurrency = 6) {
  let next = 0;
  async function lane() {
    while (next < files.length) {
      const file = files[next++]!;
      await storage.uploadFile(file.key, file.path, { contentType: contentTypeOf(file.path), cacheControl: IMMUTABLE });
      uploaded.push(file.key);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, lane));
}

async function deleteKeys(storage: StorageService, keys: string[], logger: Logger) {
  for (const key of keys) {
    await storage.delete(key).catch((err: unknown) => logger.error({ err, key }, "could not delete HLS file"));
  }
}

/**
 * One attempt at converting an uploaded video to HLS. Runs only in the worker process.
 *
 * UPLOADED/PROCESSING → PROCESSING, download the original, probe it, FFmpeg to HLS,
 * upload to `videos/<lesson>/<asset>/hls/`, then PROCESSING → READY. On error the asset
 * stays PROCESSING (with the reason) while attempts remain, and becomes FAILED on the last.
 * The temporary folder is always removed.
 */
export async function processTranscode(job: TranscodeAttempt, deps: ProcessorDeps): Promise<TranscodeOutcome> {
  const { storage, binaries, logger } = deps;
  const started = Date.now();
  const asset = await prisma.videoAsset.findUnique({ where: { id: job.assetId } });
  if (!asset) return { status: "SKIPPED", reason: "asset no longer exists" };
  if (asset.status !== "UPLOADED" && asset.status !== "PROCESSING") return { status: "SKIPPED", reason: `asset is ${asset.status}` };
  if (asset.driver !== storage.driver) return { status: "SKIPPED", reason: `asset is stored by the ${asset.driver} driver` };

  const attempts = asset.transcodeAttempts + 1;
  const claimed = await transition(prisma, asset.id, ["UPLOADED", "PROCESSING"], "PROCESSING", {
    transcodeAttempts: { increment: 1 },
    processingStartedAt: new Date(),
  });
  if (!claimed) return { status: "SKIPPED", reason: "asset changed before processing started" };

  const workDir = await mkdtemp(path.join(deps.tmpRoot ?? os.tmpdir(), "fs03-transcode-"));
  const uploaded: string[] = [];
  const timingsMs: Record<string, number> = {};
  const lap = (name: string, since: number) => {
    timingsMs[name] = Date.now() - since;
    return Date.now();
  };

  try {
    let t = Date.now();
    const input = path.join(workDir, `original${path.extname(asset.storageKey)}`);
    await storage.downloadToFile(asset.storageKey, input);
    t = lap("download", t);

    const source = await probe(input, binaries);
    await prisma.videoAsset.updateMany({ where: { id: asset.id }, data: { durationSeconds: source.durationSeconds } });
    await prisma.lesson.updateMany({
      where: { id: asset.lessonId, durationSeconds: null },
      data: { durationSeconds: Math.round(source.durationSeconds) },
    });

    const outDir = path.join(workDir, "hls");
    t = Date.now();
    const { renditions, files } = await transcodeToHls(input, outDir, source, binaries);
    t = lap("ffmpeg", t);

    const prefix = hlsPrefix(asset.lessonId, asset.id);
    const localFiles = files.map((rel) => ({ rel, key: prefix + rel, path: path.join(outDir, rel) }));
    // Segments and variant playlists first, the master last: it is the entry point.
    localFiles.sort((a, b) => Number(a.rel === MASTER_PLAYLIST) - Number(b.rel === MASTER_PLAYLIST));
    await uploadAll(storage, localFiles.filter((f) => f.rel !== MASTER_PLAYLIST), uploaded);
    await uploadAll(storage, localFiles.filter((f) => f.rel === MASTER_PLAYLIST), uploaded);
    lap("upload", t);

    const variants = await readMaster(path.join(outDir, MASTER_PLAYLIST));
    const info: RenditionInfo[] = [];
    for (const r of renditions) {
      const own = localFiles.filter((f) => f.rel.startsWith(`${r.name}/`));
      const sizes = await Promise.all(own.map((f) => stat(f.path).then((s) => s.size)));
      const v = variants.get(r.name);
      info.push({
        name: r.name,
        width: v?.width ?? 0,
        height: v?.height ?? r.height,
        bandwidth: v?.bandwidth ?? 0,
        bytes: sizes.reduce((a, b) => a + b, 0),
        segments: own.filter((f) => f.rel.endsWith(".ts")).length,
      });
    }

    const ready = await transition(prisma, asset.id, ["PROCESSING"], "READY", {
      hlsMasterKey: prefix + MASTER_PLAYLIST,
      hlsKeys: localFiles.map((f) => f.key),
      renditions: info as unknown as object,
      readyAt: new Date(),
      failureReason: null,
    });
    if (!ready) {
      // Replaced or deleted while we worked: the output belongs to nobody.
      await deleteKeys(storage, uploaded, logger);
      return { status: "SKIPPED", reason: "asset changed during processing" };
    }
    timingsMs.total = Date.now() - started;
    logger.info({ assetId: asset.id, durationSeconds: source.durationSeconds, renditions: info, timingsMs }, "transcode finished");
    return { status: "READY", renditions: info, durationSeconds: source.durationSeconds, timingsMs };
  } catch (err) {
    const reason = ((err as Error).message || "Unknown error").slice(0, 1000);
    const final = job.attempt >= job.maxAttempts || attempts >= TRANSCODE_ATTEMPTS;
    await deleteKeys(storage, uploaded, logger);
    if (final) {
      await transition(prisma, asset.id, ["PROCESSING"], "FAILED", { failureReason: reason });
    } else {
      await prisma.videoAsset.updateMany({ where: { id: asset.id, status: "PROCESSING" }, data: { failureReason: reason } });
    }
    logger.warn({ assetId: asset.id, attempt: attempts, final, reason }, "transcode attempt failed");
    throw new TranscodeError(reason, final);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
