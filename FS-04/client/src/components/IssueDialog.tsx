import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { errorMessage } from "../api/client";
import { issueApi, keys, sprintApi, workspaceApi } from "../api/endpoints";
import type { IssueDetail } from "../api/types";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { IssueAttachments } from "./IssueAttachments";
import { IssueComments } from "./IssueComments";
import { ISSUE_TYPES, PRIORITIES, titleCase } from "./issueMeta";
import { Banner, Button, ErrorState, Field, formatDate, inputClass, Modal, Spinner } from "./ui";

const schema = z.object({
  title: z.string().trim().min(1, "Title is required").max(255),
  description: z.string().max(20000),
  type: z.enum(["STORY", "TASK", "BUG", "EPIC"]),
  priority: z.enum(["LOWEST", "LOW", "MEDIUM", "HIGH", "HIGHEST"]),
  assigneeId: z.string(),
  storyPoints: z
    .string()
    .trim()
    .refine((v) => v === "" || (/^\d+$/.test(v) && Number(v) <= 100), "Whole number from 0 to 100"),
  sprintId: z.string(),
});
type FormValues = z.infer<typeof schema>;

const emptyValues = (sprintId: string | null): FormValues => ({
  title: "",
  description: "",
  type: "TASK",
  priority: "MEDIUM",
  assigneeId: "",
  storyPoints: "",
  sprintId: sprintId ?? "",
});

const valuesFrom = (issue: IssueDetail): FormValues => ({
  title: issue.title,
  description: issue.description ?? "",
  type: issue.type,
  priority: issue.priority,
  assigneeId: issue.assigneeId ?? "",
  storyPoints: issue.storyPoints === null ? "" : String(issue.storyPoints),
  sprintId: issue.sprintId ?? "",
});

interface Props {
  projectId: string;
  /** Edit this issue; omit to create a new one. */
  issueId?: string;
  defaultSprintId?: string | null;
  onClose: () => void;
}

export function IssueDialog({ projectId, issueId, defaultSprintId = null, onClose }: Props) {
  const { slug, can } = useWorkspace();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const editing = Boolean(issueId);
  const readOnly = !can("issue:write");

  const issue = useQuery({
    queryKey: keys.issue(slug, issueId ?? ""),
    queryFn: () => issueApi.get(slug, issueId!),
    enabled: editing,
  });
  const members = useQuery({ queryKey: keys.members(slug), queryFn: () => workspaceApi.members(slug) });
  const sprints = useQuery({ queryKey: keys.sprints(slug, projectId), queryFn: () => sprintApi.list(slug, projectId) });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: emptyValues(defaultSprintId) });

  useEffect(() => {
    if (issue.data) reset(valuesFrom(issue.data));
  }, [issue.data, reset]);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.boardsAll(slug) }),
      queryClient.invalidateQueries({ queryKey: keys.issuesAll(slug) }),
      queryClient.invalidateQueries({ queryKey: keys.sprints(slug, projectId) }),
      issueId ? queryClient.invalidateQueries({ queryKey: keys.issue(slug, issueId) }) : undefined,
    ]);

  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    const fields = {
      title: v.title,
      description: v.description.trim() === "" ? null : v.description,
      type: v.type,
      priority: v.priority,
      storyPoints: v.storyPoints === "" ? null : Number(v.storyPoints),
      assigneeId: v.assigneeId || null,
    };
    try {
      if (!editing) {
        await issueApi.create(slug, projectId, {
          ...fields,
          description: fields.description ?? undefined,
          storyPoints: fields.storyPoints ?? undefined,
          assigneeId: fields.assigneeId ?? undefined,
          sprintId: v.sprintId || undefined,
        });
      } else {
        await issueApi.update(slug, issueId!, fields);
        const newSprint = v.sprintId || null;
        if (newSprint !== (issue.data?.sprintId ?? null)) await issueApi.setSprint(slug, issueId!, newSprint);
      }
      await invalidate();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      await invalidate();
    }
  });

  const remove = useMutation({
    mutationFn: () => issueApi.remove(slug, issueId!),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const sprintLocked = issue.data?.sprint?.state === "COMPLETED";
  const openSprints = (sprints.data?.data ?? []).filter((s) => s.state !== "COMPLETED");
  const verb = readOnly ? "View issue" : "Edit issue";
  const title = editing ? (issue.data ? `${issue.data.key} · ${verb}` : "Issue") : "Create issue";

  // The selects must only mount once their options exist; otherwise the browser drops
  // a value (e.g. the current sprint) that is not yet among the options.
  const loadError = (editing ? issue.error : null) ?? members.error ?? sprints.error;
  if (loadError) {
    return (
      <Modal title={title} onClose={onClose} wide>
        <ErrorState
          error={loadError}
          onRetry={() => {
            if (editing) void issue.refetch();
            void members.refetch();
            void sprints.refetch();
          }}
        />
      </Modal>
    );
  }
  if ((editing && issue.isPending) || members.isPending || sprints.isPending) {
    return (
      <Modal title={title} onClose={onClose} wide>
        <Spinner />
      </Modal>
    );
  }

  return (
    <Modal title={title} onClose={onClose} wide>
      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={readOnly || isSubmitting} className="space-y-4">
          {error && <Banner>{error}</Banner>}
          {readOnly && <Banner tone="info">You have read-only access to issues.</Banner>}
          {issue.data && (
            <p className="text-xs text-slate-500">
              <span className="font-semibold text-slate-700">{issue.data.key}</span> · {issue.data.status.name} · reported by{" "}
              {issue.data.reporter.name} on {formatDate(issue.data.createdAt)}
            </p>
          )}
          <Field label="Title" error={errors.title?.message}>
            {(id) => <input id={id} className={inputClass} autoFocus={!editing} {...register("title")} />}
          </Field>
          <Field label="Description" error={errors.description?.message}>
            {(id) => <textarea id={id} rows={4} className={inputClass} {...register("description")} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type">
              {(id) => (
                <select id={id} className={inputClass} {...register("type")}>
                  {ISSUE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {titleCase(t)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Priority">
              {(id) => (
                <select id={id} className={inputClass} {...register("priority")}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {titleCase(p)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Assignee">
              {(id) => (
                <select id={id} className={inputClass} {...register("assigneeId")}>
                  <option value="">Unassigned</option>
                  {members.data?.data.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Story points" error={errors.storyPoints?.message}>
              {(id) => <input id={id} inputMode="numeric" className={inputClass} {...register("storyPoints")} />}
            </Field>
            <Field label="Sprint" hint={sprintLocked ? "Issues of a completed sprint cannot be moved." : undefined}>
              {(id) => (
                <select id={id} className={inputClass} disabled={sprintLocked} {...register("sprintId")}>
                  <option value="">Backlog</option>
                  {sprintLocked && issue.data?.sprint && <option value={issue.data.sprint.id}>{issue.data.sprint.name} (completed)</option>}
                  {openSprints.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.state === "ACTIVE" ? "(active)" : ""}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </fieldset>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
          <div>
            {editing && can("issue:delete") && (
              <Button
                variant="ghost"
                className="text-red-600"
                disabled={remove.isPending}
                onClick={() => window.confirm(`Delete ${issue.data?.key}? This cannot be undone.`) && remove.mutate()}
              >
                Delete issue
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              {readOnly ? "Close" : "Cancel"}
            </Button>
            {!readOnly && (
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Saving…" : editing ? "Save changes" : "Create issue"}
              </Button>
            )}
          </div>
        </div>
      </form>
      {editing && issueId && <IssueAttachments issueId={issueId} />}
      {editing && issueId && <IssueComments issueId={issueId} />}
    </Modal>
  );
}
