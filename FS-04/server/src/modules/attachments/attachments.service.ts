import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { can } from "../../auth/permissions.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { writeAudit } from "../../lib/audit.js";
import { conflict, forbidden, HttpError, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import type { TenantTx } from "../../lib/tenant-prisma.js";
import { deleteStoredFiles, localDisk, storage } from "../../storage/index.js";
import type { ApiPaths, StoredObject } from "../../storage/storage.js";
import type { TenantContext } from "../../types/express.js";
import type { RequestUploadInput } from "./attachments.schemas.js";
import { contentMatches, safeKeyName, SNIFF_BYTES } from "./file-types.js";

const attachmentSelect = {
  id: true,
  issueId: true,
  fileName: true,
  contentType: true,
  sizeBytes: true,
  status: true,
  createdAt: true,
  confirmedAt: true,
  uploader: { select: { id: true, name: true } },
} as const satisfies Prisma.AttachmentSelect;

const internalSelect = {
  ...attachmentSelect,
  uploaderId: true,
  storageKey: true,
  storageDriver: true,
} as const satisfies Prisma.AttachmentSelect;

type InternalAttachment = Prisma.AttachmentGetPayload<{ select: typeof internalSelect }>;

/** Tenant-scoped key layout: everything of one workspace lives under its own prefix. */
export const attachmentKey = (workspaceId: string, issueId: string, attachmentId: string, fileName: string) =>
  `workspaces/${workspaceId}/issues/${issueId}/${attachmentId}/${safeKeyName(fileName)}`;

function apiPaths(ctx: TenantContext, attachmentId: string): ApiPaths {
  const base = `/api/w/${encodeURIComponent(ctx.workspaceSlug)}/attachments/${attachmentId}`;
  return { content: `${base}/content`, confirm: `${base}/confirm` };
}

const stored = (a: InternalAttachment): StoredObject => ({
  storageKey: a.storageKey,
  contentType: a.contentType,
  sizeBytes: a.sizeBytes,
  fileName: a.fileName,
});

function present(a: InternalAttachment) {
  const { uploaderId: _u, storageKey: _k, storageDriver: _d, ...rest } = a;
  return rest;
}

async function assertIssueExists(db: TenantTx, issueId: string) {
  const issue = await db.issue.findUnique({ where: { id: issueId }, select: { id: true } });
  if (!issue) throw notFound("Issue");
}

async function findAttachment(db: TenantTx, attachmentId: string) {
  const attachment = await db.attachment.findUnique({ where: { id: attachmentId }, select: internalSelect });
  if (!attachment) throw notFound("Attachment");
  return attachment;
}

/** A READY attachment of this workspace; pending uploads are invisible here. */
async function findReady(db: TenantTx, attachmentId: string) {
  const attachment = await findAttachment(db, attachmentId);
  if (attachment.status !== "READY") throw notFound("Attachment");
  return attachment;
}

/** The caller's own unconfirmed upload; anyone else's (or a confirmed one) is "not found". */
async function findOwnPending(ctx: TenantContext, attachmentId: string) {
  const attachment = await findAttachment(ctx.db, attachmentId);
  if (attachment.uploaderId !== ctx.userId || attachment.status !== "PENDING") throw notFound("Attachment");
  if (attachment.storageDriver !== storage.driver) {
    throw conflict("This upload was started with another storage driver", "WRONG_STORAGE_DRIVER");
  }
  return attachment;
}

function assertDriver(attachment: InternalAttachment) {
  if (attachment.storageDriver !== storage.driver) {
    throw conflict("This attachment is stored with another storage driver", "WRONG_STORAGE_DRIVER");
  }
}

export async function list(ctx: TenantContext, issueId: string) {
  await assertIssueExists(ctx.db, issueId);
  const rows = await ctx.db.attachment.findMany({
    where: { issueId, status: "READY" },
    select: attachmentSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return { data: rows };
}

/** Step 1: records a PENDING attachment and returns where the browser sends the bytes. */
export async function requestUpload(ctx: TenantContext, issueId: string, input: RequestUploadInput) {
  await assertIssueExists(ctx.db, issueId);
  const id = randomUUID();
  const attachment = await ctx.db.attachment.create({
    data: {
      id,
      workspaceId: ctx.workspaceId,
      issueId,
      uploaderId: ctx.userId,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      storageKey: attachmentKey(ctx.workspaceId, issueId, id, input.fileName),
      storageDriver: storage.driver,
    },
    select: internalSelect,
  });
  const upload = await storage.uploadTarget(stored(attachment), apiPaths(ctx, id));
  return { attachment: present(attachment), upload };
}

/**
 * Step 2: checks the stored object against what was declared (size, leading bytes)
 * and marks the attachment READY. The status change is conditional on PENDING, so
 * a concurrent stale-upload sweep and a confirm cannot both win.
 */
async function finishUpload(ctx: TenantContext, attachment: InternalAttachment) {
  const object = await storage.stat(attachment.storageKey);
  if (!object) throw conflict("The file has not been uploaded yet", "UPLOAD_NOT_FOUND");

  const reject = async (status: number, code: string, message: string) => {
    await deleteStoredFiles([attachment.storageKey]);
    throw new HttpError(status, code, message);
  };
  if (object.sizeBytes !== attachment.sizeBytes) {
    await reject(400, "SIZE_MISMATCH", "The uploaded file does not have the declared size");
  }
  const head = await storage.readHead(attachment.storageKey, Math.min(SNIFF_BYTES, attachment.sizeBytes));
  if (!contentMatches(attachment.contentType, head)) {
    await reject(415, "CONTENT_MISMATCH", "The file content does not match its type");
  }

  return ctx.db.$transaction(async (tx) => {
    const confirmedAt = new Date();
    const { count } = await tx.attachment.updateMany({
      where: { id: attachment.id, status: "PENDING" },
      data: { status: "READY", confirmedAt },
    });
    if (count === 0) throw conflict("This upload is no longer pending", "UPLOAD_NOT_PENDING");
    await writeAudit(tx, ctx, {
      entityType: "attachment",
      entityId: attachment.id,
      action: "attachment.created",
      after: {
        issueId: attachment.issueId,
        fileName: attachment.fileName,
        contentType: attachment.contentType,
        sizeBytes: attachment.sizeBytes,
      },
    });
    return present(await tx.attachment.findUniqueOrThrow({ where: { id: attachment.id }, select: internalSelect }));
  });
}

/** After a direct upload to S3. (With the local driver the PUT to /content already confirms.) */
export async function confirm(ctx: TenantContext, attachmentId: string) {
  return finishUpload(ctx, await findOwnPending(ctx, attachmentId));
}

/** Local driver only: receives the bytes through the API, then confirms in the same request. */
export async function receiveContent(ctx: TenantContext, attachmentId: string, body: Readable) {
  if (!localDisk) throw conflict("Upload directly to storage with the URL from the upload request", "DIRECT_UPLOAD_REQUIRED");
  const attachment = await findOwnPending(ctx, attachmentId);
  await localDisk.save(attachment.storageKey, body, attachment.sizeBytes);
  return finishUpload(ctx, attachment);
}

/** A short-lived download URL, issued only after the tenant and role checks. */
export async function downloadUrl(ctx: TenantContext, attachmentId: string) {
  const attachment = await findReady(ctx.db, attachmentId);
  assertDriver(attachment);
  return storage.downloadUrl(stored(attachment), apiPaths(ctx, attachmentId));
}

/** Local driver only: the file and the headers to send it as a download. */
export async function localFile(ctx: TenantContext, attachmentId: string) {
  if (!localDisk) throw notFound("Attachment");
  const attachment = await findReady(ctx.db, attachmentId);
  assertDriver(attachment);
  return { attachment: stored(attachment), stream: localDisk.read(attachment.storageKey) };
}

/** Uploaders delete their own attachments; OWNER/ADMIN delete any. The object goes after the row. */
export async function remove(ctx: TenantContext, attachmentId: string) {
  const attachment = await ctx.db.$transaction(async (tx) => {
    const found = await findAttachment(tx, attachmentId);
    const own = found.uploaderId === ctx.userId;
    if (found.status !== "READY" && !own) throw notFound("Attachment");
    if (!own && !can(ctx.role, "attachment:moderate")) throw forbidden("You can only delete your own attachments");
    await tx.attachment.delete({ where: { id: attachmentId } });
    if (found.status === "READY") {
      await writeAudit(tx, ctx, {
        entityType: "attachment",
        entityId: attachmentId,
        action: "attachment.deleted",
        before: { issueId: found.issueId, fileName: found.fileName, uploaderId: found.uploaderId, sizeBytes: found.sizeBytes },
      });
    }
    return found;
  });
  await deleteStoredFiles([attachment.storageKey]);
}

/** Storage keys of every attachment matching `where`; read before deleting the rows. */
export async function storageKeys(db: TenantTx, where: Prisma.AttachmentWhereInput) {
  const rows = await db.attachment.findMany({ where, select: { storageKey: true } });
  return rows.map((r) => r.storageKey);
}

/**
 * Deletes unconfirmed uploads older than `maxAgeMs` and their stored objects.
 *
 * Safe when several API replicas run it at once: the rows are claimed with a single
 * `DELETE … RETURNING`. Postgres locks each row it deletes, so a second replica's
 * DELETE waits, re-checks and skips rows that are already gone; every key is
 * returned to exactly one replica, and only that replica deletes the object.
 */
export async function removeStaleAttachments(maxAgeMs: number): Promise<number> {
  const cutoff = new Date(Date.now() - maxAgeMs);
  const claimed = await prisma.$queryRaw<{ storageKey: string }[]>`
    DELETE FROM "Attachment"
    WHERE "status" = 'PENDING' AND "createdAt" < ${cutoff}
    RETURNING "storageKey"`;
  await deleteStoredFiles(claimed.map((r) => r.storageKey));
  if (claimed.length > 0) logger.info({ count: claimed.length }, "removed stale attachment uploads");
  return claimed.length;
}
