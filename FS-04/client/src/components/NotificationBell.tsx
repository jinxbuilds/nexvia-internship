import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { keys, notificationApi } from "../api/endpoints";
import type { AppNotification } from "../api/types";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Button, ErrorState, Spinner } from "./ui";

// The count is refreshed once a minute, and only while the tab is visible (TanStack Query
// pauses interval refetches in background tabs), so an idle browser causes no API or DB load.
const POLL_MS = 60_000;
const LIST_SIZE = 20;

function describe(n: AppNotification): { text: string; detail?: string } {
  const actor = n.data.actor?.name ?? "Someone";
  const issue = n.data.issue ? `${n.data.issue.key} ${n.data.issue.title}` : "an issue";
  const sprint = n.data.sprint?.name ?? "a sprint";
  switch (n.type) {
    case "ISSUE_ASSIGNED":
      return { text: `${actor} assigned you ${issue}` };
    case "COMMENT_ADDED":
      return { text: `${actor} commented on ${issue}`, detail: n.data.excerpt };
    case "MENTIONED":
      return { text: `${actor} mentioned you on ${issue}`, detail: n.data.excerpt };
    case "SPRINT_STARTED":
      return { text: `${actor} started ${sprint}` };
    case "SPRINT_COMPLETED":
      return { text: `${actor} completed ${sprint}` };
  }
}

/** Where clicking a notification goes: the issue on its board, or the sprint's backlog or report. */
function target(slug: string, n: AppNotification): string | null {
  const base = `/w/${slug}`;
  if (n.data.issue) return `${base}/p/${n.data.issue.projectId}/board?issue=${n.data.issue.id}`;
  if (n.data.sprint && n.type === "SPRINT_COMPLETED") return `${base}/reports?sprint=${n.data.sprint.id}`;
  if (n.data.sprint) return `${base}/p/${n.data.sprint.projectId}/backlog`;
  return null;
}

const formatWhen = (value: string) =>
  new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function NotificationBell() {
  const { slug } = useWorkspace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  const unread = useQuery({
    queryKey: keys.unreadCount(slug),
    queryFn: () => notificationApi.unreadCount(slug),
    refetchInterval: POLL_MS,
  });
  const list = useQuery({
    queryKey: keys.notifications(slug),
    queryFn: () => notificationApi.list(slug, { limit: LIST_SIZE }),
    enabled: open,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.notifications(slug) });
  const markRead = useMutation({ mutationFn: (id: string) => notificationApi.markRead(slug, id), onSettled: refresh });
  const markAll = useMutation({ mutationFn: () => notificationApi.markAllRead(slug), onSettled: refresh });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => {
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  const count = unread.data?.count ?? 0;
  const items = list.data?.data ?? [];

  const openItem = (n: AppNotification) => {
    if (!n.readAt) markRead.mutate(n.id);
    const to = target(slug, n);
    setOpen(false);
    if (to) navigate(to);
  };

  return (
    <div ref={container} className="relative">
      <button
        type="button"
        className="relative rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
        aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
          <path d="M10 2a6 6 0 0 0-6 6v2.6l-1.3 2.6A1 1 0 0 0 3.6 15h12.8a1 1 0 0 0 .9-1.8L16 10.6V8a6 6 0 0 0-6-6Zm0 16a2.5 2.5 0 0 0 2.4-2h-4.8A2.5 2.5 0 0 0 10 18Z" />
        </svg>
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="Notifications"
          className="absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg bg-white shadow-lg ring-1 ring-slate-200"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
            <span className="text-sm font-semibold">Notifications</span>
            <Button variant="ghost" className="!px-2 !py-1 text-xs" disabled={count === 0 || markAll.isPending} onClick={() => markAll.mutate()}>
              Mark all read
            </Button>
          </div>
          {list.isPending ? (
            <Spinner />
          ) : list.error ? (
            <div className="p-3">
              <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            </div>
          ) : items.length === 0 ? (
            <p className="p-4 text-center text-sm text-slate-500">You have no notifications.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
              {items.map((n) => {
                const { text, detail } = describe(n);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      className={`block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${n.readAt ? "text-slate-600" : "bg-indigo-50/60 font-medium text-slate-900"}`}
                      onClick={() => openItem(n)}
                    >
                      {!n.readAt && <span className="sr-only">Unread: </span>}
                      <span className="block">{text}</span>
                      {detail && <span className="mt-0.5 block truncate text-xs font-normal text-slate-500">“{detail}”</span>}
                      <span className="mt-0.5 block text-xs font-normal text-slate-400">{formatWhen(n.createdAt)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
