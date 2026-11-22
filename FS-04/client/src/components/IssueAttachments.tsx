import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent } from "react";
import { ApiError, apiBase, errorMessage } from "../api/client";
import { attachmentApi, keys } from "../api/endpoints";
import type { Attachment, UploadTarget } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { startDownload } from "../lib/download";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Banner, Button, ErrorState, formatDate, Spinner } from "./ui";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Same allow-list as the server (extension -> content type); the server re-checks everything. */
const TYPES_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".csv": "text/csv",
  ".md": "text/markdown",
  ".json": "application/json",
};

const ACCEPT = Object.keys(TYPES_BY_EXTENSION).join(",");

function contentTypeFor(fileName: string): string | null {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? (TYPES_BY_EXTENSION[fileName.slice(dot).toLowerCase()] ?? null) : null;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Sends the file to the upload target. A relative URL is the API itself (local storage
 * driver) and needs the session cookie; an absolute one is a presigned S3 URL, which
 * must be called without credentials.
 */
async function sendFile(target: UploadTarget, file: File): Promise<void> {
  const sameOrigin = target.url.startsWith("/");
  let response: Response;
  try {
    response = await fetch(sameOrigin ? new URL(target.url, apiBase()) : target.url, {
      method: target.method,
      headers: target.headers,
      body: file,
      credentials: sameOrigin ? "include" : "omit",
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "The upload could not reach the storage service.");
  }
  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(
      response.status,
      data?.error?.code ?? "UPLOAD_FAILED",
      data?.error?.message ?? `The upload failed (${response.status})`,
    );
  }
}

export function IssueAttachments({ issueId }: { issueId: string }) {
  const { slug, can } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const attachments = useQuery({
    queryKey: keys.attachments(slug, issueId),
    queryFn: () => attachmentApi.list(slug, issueId),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.attachments(slug, issueId) });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const contentType = contentTypeFor(file.name);
      if (!contentType) throw new Error("This file type is not allowed. Use an image, PDF, Office, text, CSV, Markdown, JSON or ZIP file.");
      if (file.size === 0) throw new Error("The file is empty.");
      if (file.size > MAX_ATTACHMENT_BYTES) throw new Error("Files can be at most 10 MB.");

      const { attachment, upload: target } = await attachmentApi.requestUpload(slug, issueId, {
        fileName: file.name,
        contentType,
        sizeBytes: file.size,
      });
      await sendFile(target, file);
      if (target.confirmUrl) await attachmentApi.confirm(slug, attachment.id);
    },
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
    onSettled: () => {
      if (input.current) input.current.value = "";
    },
  });

  const download = useMutation({
    mutationFn: async (attachment: Attachment) => {
      const { url } = await attachmentApi.downloadUrl(slug, attachment.id);
      startDownload(url.startsWith("/") ? new URL(url, apiBase()).toString() : url);
    },
    onMutate: () => setError(null),
    onError: (e) => setError(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: (attachment: Attachment) => attachmentApi.remove(slug, attachment.id),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (e) => setError(errorMessage(e)),
  });

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) upload.mutate(file);
  };

  const items = attachments.data?.data ?? [];

  return (
    <section aria-labelledby="attachments-heading" className="mt-6 border-t border-slate-200 pt-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 id="attachments-heading" className="text-sm font-semibold">
          Attachments
        </h3>
        {can("attachment:write") && (
          <>
            <input
              ref={input}
              id="attachment-file"
              type="file"
              accept={ACCEPT}
              className="sr-only"
              aria-label="Attach a file"
              disabled={upload.isPending}
              onChange={onPick}
            />
            <Button variant="secondary" disabled={upload.isPending} onClick={() => input.current?.click()}>
              {upload.isPending ? "Uploading…" : "Attach file"}
            </Button>
          </>
        )}
      </div>
      {can("attachment:write") && (
        <p className="mb-2 text-xs text-slate-500">Images, PDF, Office, text, CSV, Markdown, JSON or ZIP, up to 10 MB.</p>
      )}
      {error && (
        <div className="mb-3">
          <Banner onDismiss={() => setError(null)}>{error}</Banner>
        </div>
      )}

      {attachments.error ? (
        <ErrorState error={attachments.error} onRetry={() => void attachments.refetch()} />
      ) : attachments.isPending ? (
        <Spinner label="Loading attachments…" />
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-500">No attachments.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200" aria-label="Attachments">
          {items.map((a) => {
            const canDelete = can("attachment:write") && (a.uploader.id === user?.id || can("attachment:moderate"));
            return (
              <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-800">{a.fileName}</p>
                  <p className="text-xs text-slate-500">
                    {formatBytes(a.sizeBytes)} · {a.uploader.name} · {formatDate(a.createdAt)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  aria-label={`Download ${a.fileName}`}
                  disabled={download.isPending}
                  onClick={() => download.mutate(a)}
                >
                  Download
                </Button>
                {canDelete && (
                  <Button
                    variant="ghost"
                    className="text-red-600"
                    aria-label={`Delete ${a.fileName}`}
                    disabled={remove.isPending}
                    onClick={() => window.confirm(`Delete ${a.fileName}? This cannot be undone.`) && remove.mutate(a)}
                  >
                    Delete
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
