import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { errorMessage } from "../api/client";
import { keys, projectApi, workflowApi } from "../api/endpoints";
import type { StatusCategory, Workflow, WorkflowStatus } from "../api/types";
import { Badge, Banner, Button, EmptyState, ErrorState, inputClass, Modal, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

const CATEGORIES: { value: StatusCategory; label: string }[] = [
  { value: "TODO", label: "To do" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "DONE", label: "Done" },
];

const pairKey = (from: string, to: string) => `${from}>${to}`;
/** inputClass without the full-width block layout, for controls laid out in a row. */
const inlineInput = inputClass.replace("block w-full", "inline-block");

/** Per-project workflow editor: statuses (name, category, order) and the allowed-transition matrix. */
export function WorkflowPage() {
  const { projectId = "" } = useParams();
  const { slug, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<WorkflowStatus | null>(null);

  const project = useQuery({ queryKey: keys.project(slug, projectId), queryFn: () => projectApi.get(slug, projectId) });
  const workflow = useQuery({
    queryKey: keys.workflow(slug, projectId),
    queryFn: () => projectApi.workflow(slug, projectId),
  });

  /** Shared success/error handling: store the returned workflow and refresh everything derived from it. */
  function useWorkflowMutation<TVars>(fn: (vars: TVars) => Promise<Workflow>, onDone?: () => void) {
    return useMutation({
      mutationFn: fn,
      onMutate: () => setError(null),
      onSuccess: async (updated) => {
        queryClient.setQueryData(keys.workflow(slug, projectId), updated);
        onDone?.();
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: keys.boardsAll(slug) }),
          queryClient.invalidateQueries({ queryKey: keys.issuesAll(slug) }),
          queryClient.invalidateQueries({ queryKey: keys.audit(slug, "workflow") }),
        ]);
      },
      onError: (e) => setError(errorMessage(e)),
    });
  }

  const addStatus = useWorkflowMutation((body: { name: string; category: StatusCategory }) =>
    workflowApi.addStatus(slug, projectId, body),
  );
  const updateStatus = useWorkflowMutation((v: { id: string; name?: string; category?: StatusCategory }) =>
    workflowApi.updateStatus(slug, v.id, { name: v.name, category: v.category }),
  );
  const reorder = useWorkflowMutation((ids: string[]) => workflowApi.reorder(slug, projectId, ids));
  const deleteStatus = useWorkflowMutation(
    (v: { id: string; moveTo: string | null }) => workflowApi.deleteStatus(slug, v.id, v.moveTo),
    () => setDeleting(null),
  );
  const saveTransitions = useWorkflowMutation((pairs: { fromStatusId: string; toStatusId: string }[]) =>
    workflowApi.setTransitions(slug, projectId, pairs),
  );

  const header = (
    <PageHeader
      title={
        project.data ? (
          <>
            <span className="text-indigo-600">{project.data.key}</span> Workflow
          </>
        ) : (
          "Workflow"
        )
      }
    >
      <Link to={`/w/${slug}/p/${projectId}/board`} className="text-sm font-medium text-indigo-600 hover:underline">
        Back to board
      </Link>
    </PageHeader>
  );

  if (!can("workflow:write")) {
    return (
      <div>
        {header}
        <EmptyState title="Only workspace owners and admins can edit workflows" />
      </div>
    );
  }
  if (workflow.error) return <ErrorState error={workflow.error} onRetry={() => void workflow.refetch()} />;
  if (!workflow.data) return <Spinner />;

  const statuses = workflow.data.statuses;
  const move = (index: number, delta: number) => {
    const ids = statuses.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved!);
    reorder.mutate(ids);
  };

  return (
    <div className="space-y-6">
      {header}
      {error && <Banner onDismiss={() => setError(null)}>{error}</Banner>}

      <section aria-labelledby="statuses-heading" className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 id="statuses-heading" className="mb-1 font-semibold">
          Statuses
        </h2>
        <p className="mb-3 text-sm text-slate-500">
          Columns appear on the board in this order. Every workflow needs at least one status in each category; new
          issues start in the first “To do” status.
        </p>
        <ul className="divide-y divide-slate-100">
          {statuses.map((status, index) => (
            <StatusRow
              key={`${status.id}:${status.name}:${status.category}`}
              status={status}
              isFirst={index === 0}
              isLast={index === statuses.length - 1}
              busy={updateStatus.isPending || reorder.isPending}
              onSave={(patch) => updateStatus.mutate({ id: status.id, ...patch })}
              onMove={(delta) => move(index, delta)}
              onDelete={() => setDeleting(status)}
            />
          ))}
        </ul>
        <AddStatusForm busy={addStatus.isPending} onAdd={(body) => addStatus.mutateAsync(body)} />
      </section>

      <TransitionMatrix
        workflow={workflow.data}
        busy={saveTransitions.isPending}
        onSave={(pairs) => saveTransitions.mutate(pairs)}
      />

      {deleting && (
        <DeleteStatusDialog
          status={deleting}
          others={statuses.filter((s) => s.id !== deleting.id)}
          busy={deleteStatus.isPending}
          error={deleteStatus.error ? errorMessage(deleteStatus.error) : null}
          onCancel={() => {
            deleteStatus.reset();
            setDeleting(null);
          }}
          onConfirm={(moveTo) => deleteStatus.mutate({ id: deleting.id, moveTo })}
        />
      )}
    </div>
  );
}

function CategorySelect({
  value,
  onChange,
  label,
}: {
  value: StatusCategory;
  onChange: (v: StatusCategory) => void;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      className={`${inlineInput} w-36`}
      value={value}
      onChange={(e) => onChange(e.target.value as StatusCategory)}
    >
      {CATEGORIES.map((c) => (
        <option key={c.value} value={c.value}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

function StatusRow({
  status,
  isFirst,
  isLast,
  busy,
  onSave,
  onMove,
  onDelete,
}: {
  status: WorkflowStatus;
  isFirst: boolean;
  isLast: boolean;
  busy: boolean;
  onSave: (patch: { name?: string; category?: StatusCategory }) => void;
  onMove: (delta: number) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(status.name);
  const [category, setCategory] = useState(status.category);
  const trimmed = name.trim();
  const dirty = trimmed !== status.name || category !== status.category;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || !trimmed) return;
    onSave({
      name: trimmed !== status.name ? trimmed : undefined,
      category: category !== status.category ? category : undefined,
    });
  };

  return (
    <li className="py-2" data-status-row={status.id}>
      <form className="flex flex-wrap items-center gap-2" onSubmit={submit}>
        <input
          aria-label={`Name of ${status.name}`}
          className={`${inlineInput} w-48`}
          value={name}
          maxLength={50}
          onChange={(e) => setName(e.target.value)}
        />
        <CategorySelect label={`Category of ${status.name}`} value={category} onChange={setCategory} />
        <Button type="submit" variant="secondary" disabled={!dirty || !trimmed || busy}>
          Save
        </Button>
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" aria-label={`Move ${status.name} up`} disabled={isFirst || busy} onClick={() => onMove(-1)}>
            ↑
          </Button>
          <Button variant="ghost" aria-label={`Move ${status.name} down`} disabled={isLast || busy} onClick={() => onMove(1)}>
            ↓
          </Button>
          <Button variant="ghost" className="text-red-600" aria-label={`Delete ${status.name}`} onClick={onDelete}>
            Delete
          </Button>
        </div>
      </form>
    </li>
  );
}

function AddStatusForm({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (body: { name: string; category: StatusCategory }) => Promise<unknown>;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<StatusCategory>("IN_PROGRESS");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await onAdd({ name: name.trim(), category });
      setName("");
    } catch {
      // The page banner shows the error; keep the typed name so it can be corrected.
    }
  };

  return (
    <form className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3" onSubmit={submit}>
      <input
        aria-label="New status name"
        placeholder="New status"
        className={`${inlineInput} w-48`}
        value={name}
        maxLength={50}
        onChange={(e) => setName(e.target.value)}
      />
      <CategorySelect label="New status category" value={category} onChange={setCategory} />
      <Button type="submit" disabled={!name.trim() || busy}>
        Add status
      </Button>
    </form>
  );
}

function TransitionMatrix({
  workflow,
  busy,
  onSave,
}: {
  workflow: Workflow;
  busy: boolean;
  onSave: (pairs: { fromStatusId: string; toStatusId: string }[]) => void;
}) {
  const saved = useMemo(
    () => new Set(workflow.transitions.map((t) => pairKey(t.fromStatusId, t.toStatusId))),
    [workflow.transitions],
  );
  const [allowed, setAllowed] = useState(saved);
  useEffect(() => setAllowed(new Set(saved)), [saved]);

  const statusIds = new Set(workflow.statuses.map((s) => s.id));
  const visible = [...allowed].filter((k) => k.split(">").every((id) => statusIds.has(id)));
  const dirty = visible.length !== saved.size || visible.some((k) => !saved.has(k));

  const toggle = (key: string) =>
    setAllowed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const save = () =>
    onSave(
      visible.map((k) => {
        const [fromStatusId, toStatusId] = k.split(">") as [string, string];
        return { fromStatusId, toStatusId };
      }),
    );

  const noWayIn = (id: string) => !workflow.statuses.some((s) => s.id !== id && allowed.has(pairKey(s.id, id)));

  return (
    <section aria-labelledby="transitions-heading" className="rounded-lg border border-slate-200 bg-white p-4">
      <h2 id="transitions-heading" className="mb-1 font-semibold">
        Allowed transitions
      </h2>
      <p className="mb-3 text-sm text-slate-500">
        Tick a cell to allow moving an issue from the row’s status to the column’s status. Other moves are rejected.
      </p>
      <div className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr>
              <th scope="col" className="p-2 text-left text-xs font-medium uppercase text-slate-500">
                From \ To
              </th>
              {workflow.statuses.map((to) => (
                <th key={to.id} scope="col" className="p-2 text-center font-medium">
                  {to.name}
                  {noWayIn(to.id) && (
                    <div>
                      <Badge className="bg-amber-100 text-amber-800">no way in</Badge>
                    </div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {workflow.statuses.map((from) => (
              <tr key={from.id} className="border-t border-slate-100">
                <th scope="row" className="p-2 text-left font-medium">
                  {from.name}
                </th>
                {workflow.statuses.map((to) => {
                  const key = pairKey(from.id, to.id);
                  return (
                    <td key={to.id} className="p-2 text-center">
                      {from.id === to.id ? (
                        <span className="text-slate-300" aria-hidden="true">
                          —
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={`${from.name} to ${to.name}`}
                          className="h-4 w-4"
                          checked={allowed.has(key)}
                          onChange={() => toggle(key)}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex gap-2">
        <Button disabled={!dirty || busy} onClick={save}>
          Save transitions
        </Button>
        <Button variant="secondary" disabled={!dirty || busy} onClick={() => setAllowed(new Set(saved))}>
          Reset
        </Button>
      </div>
    </section>
  );
}

function DeleteStatusDialog({
  status,
  others,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  status: WorkflowStatus;
  others: WorkflowStatus[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (moveTo: string | null) => void;
}) {
  const preferred = others.find((s) => s.category === status.category) ?? others[0];
  const [moveTo, setMoveTo] = useState(preferred?.id ?? "");

  return (
    <Modal title={`Delete “${status.name}”`} onClose={onCancel}>
      <div className="space-y-3 text-sm">
        <p>Issues currently in “{status.name}” will be moved to the status you choose, at the end of that column.</p>
        <label className="block">
          <span className="mb-1 block font-medium text-slate-700">Move its issues to</span>
          <select className={inputClass} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {error && <Banner>{error}</Banner>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy || !moveTo} onClick={() => onConfirm(moveTo || null)}>
            Delete status
          </Button>
        </div>
      </div>
    </Modal>
  );
}
