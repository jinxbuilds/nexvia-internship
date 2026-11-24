import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../api/client";
import { commentApi, keys } from "../api/endpoints";
import type { IssueComment } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Markdown } from "./Markdown";
import { Banner, Button, ErrorState, inputClass, Spinner } from "./ui";

const PAGE_SIZE = 20;
const MAX_LENGTH = 10_000;

const formatDateTime = (value: string) =>
  new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Comment thread of one issue: newest first, "Load older" pages back. */
export function IssueComments({ issueId }: { issueId: string }) {
  const { slug, can } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const comments = useInfiniteQuery({
    queryKey: keys.comments(slug, issueId),
    queryFn: ({ pageParam }) => commentApi.list(slug, issueId, { cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.comments(slug, issueId) });

  const create = useMutation({
    mutationFn: (body: string) => commentApi.create(slug, issueId, body),
    onMutate: () => setError(null),
    onSuccess: async () => {
      setDraft("");
      await refresh();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim()) create.mutate(draft);
  };

  const items = comments.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <section aria-labelledby="comments-heading" className="mt-6 border-t border-slate-200 pt-4">
      <h3 id="comments-heading" className="mb-3 text-sm font-semibold">
        Comments
      </h3>
      {error && (
        <div className="mb-3">
          <Banner onDismiss={() => setError(null)}>{error}</Banner>
        </div>
      )}

      {can("comment:write") ? (
        <form onSubmit={submit} className="mb-4 space-y-2">
          <label htmlFor="new-comment" className="sr-only">
            Add a comment
          </label>
          <textarea
            id="new-comment"
            rows={3}
            maxLength={MAX_LENGTH}
            placeholder="Add a comment (Markdown supported)"
            className={inputClass}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-500">Mention a member with @ and their email, e.g. @dana@example.com.</p>
            <Button type="submit" disabled={!draft.trim() || create.isPending}>
              {create.isPending ? "Posting…" : "Comment"}
            </Button>
          </div>
        </form>
      ) : (
        <p className="mb-3 text-xs text-slate-500">You can read comments but not add them.</p>
      )}

      {comments.error ? (
        <ErrorState error={comments.error} onRetry={() => void comments.refetch()} />
      ) : comments.isPending ? (
        <Spinner label="Loading comments…" />
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-500">No comments yet.</p>
      ) : (
        <ul className="space-y-3" aria-label="Comments">
          {items.map((c) => (
            <CommentItem
              key={c.id}
              comment={c}
              canEdit={c.author.id === user?.id && can("comment:write")}
              canDelete={can("comment:write") && (c.author.id === user?.id || can("comment:moderate"))}
              onChanged={refresh}
              onError={setError}
            />
          ))}
        </ul>
      )}

      {comments.hasNextPage && (
        <div className="mt-3 text-center">
          <Button variant="secondary" disabled={comments.isFetchingNextPage} onClick={() => void comments.fetchNextPage()}>
            {comments.isFetchingNextPage ? "Loading…" : "Load older comments"}
          </Button>
        </div>
      )}
    </section>
  );
}

function CommentItem({
  comment,
  canEdit,
  canDelete,
  onChanged,
  onError,
}: {
  comment: IssueComment;
  canEdit: boolean;
  canDelete: boolean;
  onChanged: () => Promise<unknown>;
  onError: (message: string | null) => void;
}) {
  const { slug } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(comment.body);

  const save = useMutation({
    mutationFn: () => commentApi.update(slug, comment.id, text),
    onMutate: () => onError(null),
    onSuccess: async () => {
      setEditing(false);
      await onChanged();
    },
    onError: (e) => onError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => commentApi.remove(slug, comment.id),
    onMutate: () => onError(null),
    onSuccess: onChanged,
    onError: (e) => onError(errorMessage(e)),
  });

  return (
    <li className="rounded-md border border-slate-200 p-3" data-comment-id={comment.id}>
      <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <span className="font-semibold text-slate-700">{comment.author.name}</span>
        <time dateTime={comment.createdAt}>{formatDateTime(comment.createdAt)}</time>
        {comment.editedAt && (
          <span title={`Edited ${formatDateTime(comment.editedAt)}`} className="italic">
            (edited)
          </span>
        )}
        <span className="ml-auto flex gap-1">
          {canEdit && !editing && (
            <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          {canDelete && !editing && (
            <Button
              variant="ghost"
              className="px-2 py-0.5 text-xs text-red-600"
              disabled={remove.isPending}
              onClick={() => window.confirm("Delete this comment? This cannot be undone.") && remove.mutate()}
            >
              Delete
            </Button>
          )}
        </span>
      </div>
      {editing ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) save.mutate();
          }}
        >
          <label htmlFor={`edit-${comment.id}`} className="sr-only">
            Edit comment
          </label>
          <textarea
            id={`edit-${comment.id}`}
            rows={3}
            maxLength={MAX_LENGTH}
            className={inputClass}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setText(comment.body);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!text.trim() || save.isPending}>
              Save
            </Button>
          </div>
        </form>
      ) : (
        <Markdown source={comment.body} />
      )}
    </li>
  );
}
