import type { Request, Response } from "express";
import { pipeline } from "node:stream/promises";
import { parseId } from "../../lib/validation.js";
import { ctxOf } from "../../middleware/workspace-context.js";
import { contentDisposition } from "../../storage/storage.js";
import { requestUploadSchema } from "./attachments.schemas.js";
import * as service from "./attachments.service.js";

const issueId = (req: Request) => parseId(req.params.issueId, "Issue");
const attachmentId = (req: Request) => parseId(req.params.attachmentId, "Attachment");

export async function list(req: Request, res: Response) {
  res.json(await service.list(ctxOf(req), issueId(req)));
}

export async function requestUpload(req: Request, res: Response) {
  const id = issueId(req);
  const input = requestUploadSchema.parse(req.body);
  res.status(201).json(await service.requestUpload(ctxOf(req), id, input));
}

export async function confirm(req: Request, res: Response) {
  res.json(await service.confirm(ctxOf(req), attachmentId(req)));
}

/** Local driver: the browser PUTs the raw bytes here. */
export async function receiveContent(req: Request, res: Response) {
  res.json(await service.receiveContent(ctxOf(req), attachmentId(req), req));
}

export async function download(req: Request, res: Response) {
  const link = await service.downloadUrl(ctxOf(req), attachmentId(req));
  res.set("Cache-Control", "private, no-store").json(link);
}

/** Local driver: streams the file as a download (never rendered inline). */
export async function serveContent(req: Request, res: Response) {
  const { attachment, stream } = await service.localFile(ctxOf(req), attachmentId(req));
  res.set({
    "Content-Type": attachment.contentType,
    "Content-Length": String(attachment.sizeBytes),
    "Content-Disposition": contentDisposition(attachment.fileName),
    "Cache-Control": "private, no-store",
  });
  await pipeline(stream, res);
}

export async function remove(req: Request, res: Response) {
  await service.remove(ctxOf(req), attachmentId(req));
  res.status(204).end();
}
