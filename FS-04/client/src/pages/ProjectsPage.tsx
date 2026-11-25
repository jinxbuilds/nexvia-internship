import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { keys, projectApi } from "../api/endpoints";
import { ApiErrorBanner } from "../components/ApiErrorBanner";
import { Button, EmptyState, ErrorState, Field, inputClass, Modal, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

const schema = z.object({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/, "2–10 letters/digits, starting with a letter"),
  name: z.string().trim().min(1, "Name is required").max(100),
  description: z.string().trim().max(5000),
});
type FormValues = z.infer<typeof schema>;

function CreateProjectDialog({ onClose }: { onClose: () => void }) {
  const { slug } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { key: "", name: "", description: "" } });
  const create = useMutation({
    mutationFn: (v: FormValues) => projectApi.create(slug, { ...v, description: v.description || undefined }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: keys.projects(slug) });
      navigate(`/w/${slug}/p/${project.id}/board`);
    },
  });

  return (
    <Modal title="New project" onClose={onClose}>
      <form onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-4" noValidate>
        {create.error && <ApiErrorBanner error={create.error} />}
        <Field label="Name" error={errors.name?.message}>
          {(id) => <input id={id} className={inputClass} {...register("name")} />}
        </Field>
        <Field label="Key" error={errors.key?.message} hint="Prefix of issue keys, e.g. WEB → WEB-1. Cannot be changed later.">
          {(id) => <input id={id} className={`${inputClass} uppercase`} {...register("key")} />}
        </Field>
        <Field label="Description" error={errors.description?.message}>
          {(id) => <textarea id={id} rows={3} className={inputClass} {...register("description")} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create project"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ProjectsPage() {
  const { slug, workspace, can } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const projects = useQuery({ queryKey: keys.projects(slug), queryFn: () => projectApi.list(slug) });

  return (
    <div>
      <PageHeader title={`${workspace.name} · Projects`}>
        {can("project:write") && <Button onClick={() => setCreating(true)}>New project</Button>}
      </PageHeader>
      {projects.isPending && <Spinner />}
      {projects.error && <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />}
      {projects.data && projects.data.data.length === 0 && (
        <EmptyState title="No projects yet">
          {can("project:write") ? "Create the first project to get a board and backlog." : "An owner or admin can create one."}
        </EmptyState>
      )}
      {projects.data && projects.data.data.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {projects.data.data.map((p) => (
            <li key={p.id} className="flex flex-col rounded-lg bg-white p-4 ring-1 ring-slate-200">
              <Link to={`/w/${slug}/p/${p.id}/board`} className="group">
                <span className="text-xs font-semibold text-indigo-600">{p.key}</span>
                <h2 className="font-medium group-hover:underline">{p.name}</h2>
              </Link>
              {p.description && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{p.description}</p>}
              <div className="mt-auto flex items-center justify-between pt-3 text-sm">
                <span className="text-slate-500">{p._count?.issues ?? 0} issues</span>
                <span className="flex gap-3">
                  <Link className="font-medium text-indigo-600 hover:underline" to={`/w/${slug}/p/${p.id}/board`}>
                    Board
                  </Link>
                  <Link className="font-medium text-indigo-600 hover:underline" to={`/w/${slug}/p/${p.id}/backlog`}>
                    Backlog
                  </Link>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {creating && <CreateProjectDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
