import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { instructor } from "../api/endpoints";
import type { CourseTree, LiveSession } from "../api/types";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageSpinner, errorMessage } from "../components/ui";
import { formatDateTime } from "../live/LiveSessionList";

const statusStyle = { SCHEDULED: "bg-sky-100 text-sky-800", LIVE: "bg-red-100 text-red-800", ENDED: "bg-slate-100 text-slate-700" } as const;
const statusLabel = { SCHEDULED: "Scheduled", LIVE: "Live", ENDED: "Ended" } as const;

/** Schedule, start and end live classes of one course. */
export function LiveClassesPanel({ course }: { course: CourseTree }) {
  const queryClient = useQueryClient();
  const key = ["instructor", "live", course.id] as const;
  const sessions = useQuery({ queryKey: key, queryFn: () => instructor.liveSessions(course.id) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const schedule = useMutation({
    mutationFn: () => instructor.scheduleLive(course.id, { title: title.trim(), scheduledAt: new Date(when).toISOString() }),
    onSuccess: async () => {
      setTitle("");
      setWhen("");
      await refresh();
    },
  });
  const act = useMutation({
    mutationFn: ({ action, id }: { action: "start" | "end" | "cancel"; id: string }): Promise<unknown> =>
      action === "start" ? instructor.startLive(id) : action === "end" ? instructor.endLive(id) : instructor.cancelLive(id),
    onSettled: refresh,
  });

  if (course.status !== "PUBLISHED") {
    return <Alert tone="info">Live classes can be scheduled once the course is published, because only then can students enroll.</Alert>;
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() && when) schedule.mutate();
  };

  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
          <Field label="Class title">
            <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} required />
          </Field>
          <Field label="Date and time">
            <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
          </Field>
          <Button type="submit" busy={schedule.isPending}>
            Schedule
          </Button>
        </form>
        {schedule.isError && (
          <div className="mt-3">
            <Alert tone="error">{errorMessage(schedule.error)}</Alert>
          </div>
        )}
      </Card>

      {act.isError && <Alert tone="error">{errorMessage(act.error)}</Alert>}

      {sessions.isPending ? (
        <PageSpinner />
      ) : sessions.isError ? (
        <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />
      ) : sessions.data.length === 0 ? (
        <EmptyState title="No live classes yet">Schedule one above; enrolled students see it on the course page and their dashboard.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {sessions.data.map((s) => (
            <li key={s.id}>
              <SessionRow session={s} busy={act.isPending && act.variables?.id === s.id} onAction={(action) => act.mutate({ action, id: s.id })} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SessionRow({ session: s, busy, onAction }: { session: LiveSession; busy: boolean; onAction: (a: "start" | "end" | "cancel") => void }) {
  return (
    <Card className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{s.title}</p>
        <p className="text-sm text-slate-600">{formatDateTime(s.scheduledAt)}</p>
      </div>
      <Badge className={statusStyle[s.status]}>{statusLabel[s.status]}</Badge>
      {s.status === "SCHEDULED" && (
        <>
          <Button busy={busy} onClick={() => onAction("start")}>
            Start class
          </Button>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Cancel "${s.title}"?`)) onAction("cancel");
            }}
          >
            Cancel
          </Button>
        </>
      )}
      {s.status === "LIVE" && (
        <>
          <Link to={`/live/${s.id}`} className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            Join live class
          </Link>
          <Button
            variant="danger"
            busy={busy}
            onClick={() => {
              if (window.confirm(`End "${s.title}" for everyone?`)) onAction("end");
            }}
          >
            End class
          </Button>
        </>
      )}
    </Card>
  );
}
