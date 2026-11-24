import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useParams } from "react-router";
import { z } from "zod";
import { errorMessage } from "../api/client";
import { issueApi, keys, projectApi, sprintApi } from "../api/endpoints";
import type { IssueCard, Sprint } from "../api/types";
import { IssueDialog } from "../components/IssueDialog";
import { Points, PriorityLabel, TypeBadge } from "../components/issueMeta";
import { Badge, Banner, Button, EmptyState, ErrorState, Field, formatDate, inputClass, Modal, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

const ISSUE_LIMIT = 200;

const sprintSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100),
    goal: z.string().trim().max(1000),
    startDate: z.string(),
    endDate: z.string(),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate > v.startDate, { message: "End must be after start", path: ["endDate"] });
type SprintValues = z.infer<typeof sprintSchema>;

function CreateSprintDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { slug } = useWorkspace();
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SprintValues>({ resolver: zodResolver(sprintSchema), defaultValues: { name: "", goal: "", startDate: "", endDate: "" } });
  const create = useMutation({
    mutationFn: (v: SprintValues) =>
      sprintApi.create(slug, projectId, {
        name: v.name,
        goal: v.goal || undefined,
        startDate: v.startDate || undefined,
        endDate: v.endDate || undefined,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.sprints(slug, projectId) });
      onClose();
    },
  });

  return (
    <Modal title="New sprint" onClose={onClose}>
      <form onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4" noValidate>
        {create.error && <Banner>{errorMessage(create.error)}</Banner>}
        <Field label="Name" error={errors.name?.message}>
          {(id) => <input id={id} className={inputClass} {...register("name")} />}
        </Field>
        <Field label="Goal" error={errors.goal?.message}>
          {(id) => <input id={id} className={inputClass} {...register("goal")} />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date">{(id) => <input id={id} type="date" className={inputClass} {...register("startDate")} />}</Field>
          <Field label="End date" error={errors.endDate?.message}>
            {(id) => <input id={id} type="date" className={inputClass} {...register("endDate")} />}
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create sprint"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CompleteSprintDialog({ sprint, planned, onClose, onDone }: { sprint: Sprint; planned: Sprint[]; onClose: () => void; onDone: (msg: string) => void }) {
  const { slug } = useWorkspace();
  const queryClient = useQueryClient();
  const [target, setTarget] = useState("");
  const complete = useMutation({
    mutationFn: () => sprintApi.complete(slug, sprint.id, target || null),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.sprints(slug, sprint.projectId) }),
        queryClient.invalidateQueries({ queryKey: keys.issuesAll(slug) }),
        queryClient.invalidateQueries({ queryKey: keys.boardsAll(slug) }),
      ]);
      onDone(
        `${sprint.name} completed: ${result.summary.completedIssues} done, ${result.summary.movedIssues} unfinished moved to ${
          target ? (planned.find((s) => s.id === target)?.name ?? "the next sprint") : "the backlog"
        }.`,
      );
      onClose();
    },
  });

  return (
    <Modal title={`Complete ${sprint.name}`} onClose={onClose}>
      <div className="space-y-4">
        {complete.error && <Banner>{errorMessage(complete.error)}</Banner>}
        <p className="text-sm text-slate-600">Issues that are not in a “done” status will be moved.</p>
        <Field label="Move unfinished issues to">
          {(id) => (
            <select id={id} className={inputClass} value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Backlog</option>
              {planned.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => complete.mutate()} disabled={complete.isPending}>
            {complete.isPending ? "Completing…" : "Complete sprint"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function IssueRow({
  issue,
  statusName,
  targets,
  canMove,
  moving,
  onMove,
  onOpen,
}: {
  issue: IssueCard;
  statusName: string;
  targets: { id: string; label: string }[];
  canMove: boolean;
  moving: boolean;
  onMove: (sprintId: string | null) => void;
  onOpen: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm hover:bg-slate-50">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="w-16 shrink-0 text-xs font-semibold text-slate-500">{issue.key}</span>
        <span className="truncate">{issue.title}</span>
      </button>
      <span className="flex items-center gap-2">
        <TypeBadge type={issue.type} />
        <PriorityLabel priority={issue.priority} />
        <Badge>{statusName}</Badge>
        <Points value={issue.storyPoints} />
        <span className="hidden w-28 truncate text-xs text-slate-500 md:inline">{issue.assignee?.name ?? "Unassigned"}</span>
        {canMove && (
          <select
            aria-label={`Move ${issue.key} to`}
            className="rounded-md border border-slate-300 bg-white px-1.5 py-0.5 text-xs"
            value=""
            disabled={moving}
            onChange={(e) => onMove(e.target.value === "__backlog" ? null : e.target.value)}
          >
            <option value="" disabled>
              Move to…
            </option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </span>
    </li>
  );
}

type DialogState =
  | { kind: "issue"; issueId?: string; sprintId: string | null }
  | { kind: "sprint" }
  | { kind: "complete"; sprint: Sprint }
  | null;

export function BacklogPage() {
  const { projectId = "" } = useParams();
  const { slug, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);

  const project = useQuery({ queryKey: keys.project(slug, projectId), queryFn: () => projectApi.get(slug, projectId) });
  const workflow = useQuery({ queryKey: keys.workflow(slug, projectId), queryFn: () => projectApi.workflow(slug, projectId) });
  const sprints = useQuery({ queryKey: keys.sprints(slug, projectId), queryFn: () => sprintApi.list(slug, projectId) });
  const issues = useQuery({
    queryKey: keys.issues(slug, projectId),
    queryFn: () => issueApi.list(slug, projectId, { limit: ISSUE_LIMIT }),
  });

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.issuesAll(slug) }),
      queryClient.invalidateQueries({ queryKey: keys.sprints(slug, projectId) }),
      queryClient.invalidateQueries({ queryKey: keys.boardsAll(slug) }),
    ]);
  const onError = (e: unknown) => setMessage({ tone: "error", text: errorMessage(e) });

  const moveIssue = useMutation({
    mutationFn: ({ issueId, sprintId }: { issueId: string; sprintId: string | null }) => issueApi.setSprint(slug, issueId, sprintId),
    onSuccess: () => {
      setMessage(null);
      return invalidate();
    },
    onError,
  });
  const startSprint = useMutation({
    mutationFn: (sprintId: string) => sprintApi.start(slug, sprintId),
    onSuccess: (sprint) => {
      setMessage({ tone: "info", text: `${sprint.name} started.` });
      return invalidate();
    },
    onError,
  });
  const deleteSprint = useMutation({
    mutationFn: (sprintId: string) => sprintApi.remove(slug, sprintId),
    onSuccess: () => {
      setMessage(null);
      return invalidate();
    },
    onError,
  });

  const loadError = project.error ?? workflow.error ?? sprints.error ?? issues.error;
  if (loadError) {
    return (
      <ErrorState
        error={loadError}
        onRetry={() => [project, workflow, sprints, issues].forEach((q) => void q.refetch())}
      />
    );
  }
  if (!project.data || !workflow.data || !sprints.data || !issues.data) return <Spinner />;

  const statusName = new Map(workflow.data.statuses.map((s) => [s.id, s.name]));
  const allSprints = sprints.data.data;
  const open = allSprints.filter((s) => s.state !== "COMPLETED").sort((a, b) => (a.state === "ACTIVE" ? -1 : b.state === "ACTIVE" ? 1 : 0));
  const completed = allSprints.filter((s) => s.state === "COMPLETED");
  const planned = open.filter((s) => s.state === "PLANNED");
  const hasActive = open.some((s) => s.state === "ACTIVE");
  const bySprint = (sprintId: string | null) => issues.data.data.filter((i) => i.sprintId === sprintId);

  const canWriteIssues = can("issue:write");
  const canWriteSprints = can("sprint:write");

  const targetsFor = (current: string | null) =>
    [
      ...(current === null ? [] : [{ id: "__backlog", label: "Backlog" }]),
      ...open.filter((s) => s.id !== current).map((s) => ({ id: s.id, label: s.name })),
    ];

  const renderIssues = (list: IssueCard[], sprintId: string | null) =>
    list.length === 0 ? (
      <p className="px-3 py-4 text-center text-sm text-slate-400">No issues</p>
    ) : (
      <ul className="divide-y divide-slate-100">
        {list.map((issue) => (
          <IssueRow
            key={issue.id}
            issue={issue}
            statusName={statusName.get(issue.statusId) ?? "—"}
            targets={targetsFor(sprintId)}
            canMove={canWriteIssues}
            moving={moveIssue.isPending}
            onMove={(target) => moveIssue.mutate({ issueId: issue.id, sprintId: target })}
            onOpen={() => setDialog({ kind: "issue", issueId: issue.id, sprintId })}
          />
        ))}
      </ul>
    );

  const points = (list: IssueCard[]) => list.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
  const backlog = bySprint(null);

  return (
    <div className="max-w-5xl">
      <PageHeader
        title={
          <>
            <span className="text-indigo-600">{project.data.key}</span> Backlog &amp; sprints
          </>
        }
      >
        {canWriteSprints && (
          <Button variant="secondary" onClick={() => setDialog({ kind: "sprint" })}>
            New sprint
          </Button>
        )}
        {canWriteIssues && <Button onClick={() => setDialog({ kind: "issue", sprintId: null })}>Create issue</Button>}
      </PageHeader>

      {message && (
        <div className="mb-3">
          <Banner tone={message.tone} onDismiss={() => setMessage(null)}>
            {message.text}
          </Banner>
        </div>
      )}
      {issues.data.total > issues.data.data.length && (
        <div className="mb-3">
          <Banner tone="info">
            Showing the first {issues.data.data.length} of {issues.data.total} issues.
          </Banner>
        </div>
      )}

      <div className="space-y-4">
        {open.length === 0 && (
          <EmptyState title="No open sprints">{canWriteSprints ? "Create a sprint to start planning." : "An admin can create sprints."}</EmptyState>
        )}
        {open.map((sprint) => {
          const list = bySprint(sprint.id);
          return (
            <section key={sprint.id} aria-label={sprint.name} className="rounded-lg bg-white ring-1 ring-slate-200">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
                <div>
                  <h2 className="font-medium">
                    {sprint.name}{" "}
                    <Badge className={sprint.state === "ACTIVE" ? "bg-emerald-100 text-emerald-800" : undefined}>{sprint.state.toLowerCase()}</Badge>
                  </h2>
                  <p className="text-xs text-slate-500">
                    {formatDate(sprint.startDate)} – {formatDate(sprint.endDate)} · {list.length} issues · {points(list)} points
                    {sprint.goal && <> · {sprint.goal}</>}
                  </p>
                </div>
                {canWriteSprints && (
                  <div className="flex gap-2">
                    {sprint.state === "PLANNED" && (
                      <>
                        <Button
                          variant="secondary"
                          disabled={hasActive || startSprint.isPending}
                          title={hasActive ? "Complete the active sprint first" : undefined}
                          onClick={() => startSprint.mutate(sprint.id)}
                        >
                          Start sprint
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-red-600"
                          disabled={deleteSprint.isPending}
                          onClick={() => window.confirm(`Delete ${sprint.name}? Its issues go back to the backlog.`) && deleteSprint.mutate(sprint.id)}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                    {sprint.state === "ACTIVE" && (
                      <Button variant="secondary" onClick={() => setDialog({ kind: "complete", sprint })}>
                        Complete sprint
                      </Button>
                    )}
                  </div>
                )}
              </header>
              {renderIssues(list, sprint.id)}
            </section>
          );
        })}

        <section aria-label="Backlog" className="rounded-lg bg-white ring-1 ring-slate-200">
          <header className="border-b border-slate-200 px-3 py-2">
            <h2 className="font-medium">Backlog</h2>
            <p className="text-xs text-slate-500">
              {backlog.length} issues · {points(backlog)} points
            </p>
          </header>
          {renderIssues(backlog, null)}
        </section>

        {completed.length > 0 && (
          <section className="rounded-lg bg-white ring-1 ring-slate-200">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium"
              aria-expanded={showCompleted}
              onClick={() => setShowCompleted((s) => !s)}
            >
              Completed sprints ({completed.length})
              <span className="text-slate-400">{showCompleted ? "▲" : "▼"}</span>
            </button>
            {showCompleted && (
              <ul className="divide-y divide-slate-100 border-t border-slate-200">
                {completed.map((s) => (
                  <li key={s.id} className="px-3 py-2 text-sm">
                    <span className="font-medium">{s.name}</span>{" "}
                    <span className="text-slate-500">
                      · completed {formatDate(s.completedAt)} · {s._count?.issues ?? 0} issues
                    </span>{" "}
                    {can("report:read") && (
                      <Link to={`/w/${slug}/reports?sprint=${s.id}`} className="font-medium text-indigo-600 hover:underline">
                        View report
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {dialog?.kind === "issue" && (
        <IssueDialog projectId={projectId} issueId={dialog.issueId} defaultSprintId={dialog.sprintId} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "sprint" && <CreateSprintDialog projectId={projectId} onClose={() => setDialog(null)} />}
      {dialog?.kind === "complete" && (
        <CompleteSprintDialog
          sprint={dialog.sprint}
          planned={planned}
          onClose={() => setDialog(null)}
          onDone={(text) => setMessage({ tone: "info", text })}
        />
      )}
    </div>
  );
}
