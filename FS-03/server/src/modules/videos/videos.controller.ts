import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import { userOf } from "../../middleware/auth.js";
import { notFound } from "../../lib/errors.js";
import { parseId } from "../../lib/validation.js";
import { localDisk } from "../../storage/index.js";
import { parseRange } from "../../storage/range.js";
import * as videos from "./videos.service.js";
import { retryTranscode } from "./transcode.service.js";

export async function createUpload(req: Request, res: Response) {
  const input = videos.createUploadSchema.parse(req.body);
  const result = await videos.createUpload(parseId(req.params.lessonId, "Lesson"), userOf(req).id, input);
  res.status(201).json(result);
}

export async function uploadContent(req: Request, res: Response) {
  const asset = await videos.receiveContent(
    parseId(req.params.assetId, "Video"),
    userOf(req).id,
    req.headers["content-type"],
    req,
  );
  res.json(asset);
}

export async function completeUpload(req: Request, res: Response) {
  res.json(await videos.completeUpload(parseId(req.params.assetId, "Video"), userOf(req).id));
}

export async function retry(req: Request, res: Response) {
  res.status(202).json(await retryTranscode(parseId(req.params.assetId, "Video"), userOf(req).id));
}

/** Local driver: serves the HLS playlists and segments of a READY video (`/hls/master.m3u8`, `/hls/720p/seg_000.ts`). */
export async function hlsFile(req: Request, res: Response) {
  const file = [req.params.rendition, req.params.file].filter(Boolean).join("/");
  const found = await videos.localHlsFile(parseId(req.params.lessonId, "Lesson"), userOf(req), file);
  res.set({
    "Content-Type": found.contentType,
    "Content-Length": String(found.sizeBytes),
    "Cache-Control": "private, no-store",
  });
  try {
    await pipeline(localDisk!.read(found.key), res);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") throw err;
  }
}

/**
 * Plays a lesson's video. S3: redirects to a fresh CloudFront signed URL.
 * Local: streams the original file with HTTP Range support so players can seek.
 */
export async function stream(req: Request, res: Response) {
  const { asset, signed, sizeBytes } = await videos.playableVideo(parseId(req.params.lessonId, "Lesson"), userOf(req));
  if (signed) {
    res.set("Cache-Control", "private, no-store").redirect(302, signed.url);
    return;
  }
  if (!localDisk) throw notFound("Video");
  const range = parseRange(req.headers.range, sizeBytes);

  res.set({
    "Content-Type": asset.mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  });

  if (range.kind === "unsatisfiable") {
    res.status(416).set("Content-Range", `bytes */${sizeBytes}`).end();
    return;
  }

  if (range.kind === "partial") {
    const { start, end } = range.range;
    res.status(206).set({ "Content-Range": `bytes ${start}-${end}/${sizeBytes}`, "Content-Length": String(end - start + 1) });
  } else {
    res.status(200).set("Content-Length", String(sizeBytes));
  }

  if (req.method === "HEAD") {
    res.end();
    return;
  }

  try {
    await pipeline(localDisk.read(asset.storageKey, range.kind === "partial" ? range.range : undefined), res);
  } catch (err) {
    // Players routinely abort a request when seeking; that is not an error.
    if ((err as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") throw err;
  }
}
