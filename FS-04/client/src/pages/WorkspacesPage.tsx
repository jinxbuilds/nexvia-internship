import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { errorMessage } from "../api/client";
import { keys, workspaceApi } from "../api/endpoints";
import { Banner, Button, EmptyState, ErrorState, Field, inputClass, PageHeader, Spinner } from "../components/ui";
import { UserMenu } from "../workspace/WorkspaceLayout";

const schema = z.object({
  name: z.string().trim().min(2, "At least 2 characters").max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), "Lowercase letters, digits and single hyphens")
    .refine((v) => v === "" || (v.length >= 3 && v.length <= 40), "3–40 characters"),
});
type FormValues = z.infer<typeof schema>;

export function WorkspacesPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const list = useQuery({ queryKey: keys.workspaces, queryFn: workspaceApi.list });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { name: "", slug: "" } });

  const create = useMutation({
    mutationFn: (v: FormValues) => workspaceApi.create({ name: v.name, slug: v.slug || undefined }),
    onSuccess: async (ws) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.workspaces }),
        queryClient.invalidateQueries({ queryKey: keys.me }),
      ]);
      navigate(`/w/${ws.slug}`);
    },
  });

  return (
    <div className="min-h-screen">
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4">
        <span className="text-sm font-semibold text-indigo-600">FS-04 Projects</span>
        <UserMenu />
      </header>
      <main className="mx-auto max-w-3xl p-4 sm:p-6">
        <PageHeader title="Your workspaces" />
        {list.isPending && <Spinner />}
        {list.error && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
        {list.data && list.data.data.length === 0 && (
          <EmptyState title="You are not in any workspace yet">Create one below, or ask an admin to add you.</EmptyState>
        )}
        {list.data && list.data.data.length > 0 && (
          <ul className="divide-y divide-slate-200 rounded-lg bg-white ring-1 ring-slate-200">
            {list.data.data.map((ws) => (
              <li key={ws.id}>
                <Link to={`/w/${ws.slug}`} className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
                  <span>
                    <span className="font-medium">{ws.name}</span>
                    <span className="ml-2 text-sm text-slate-500">/{ws.slug}</span>
                  </span>
                  <span className="text-xs text-slate-500">{ws.role}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <section className="mt-8 rounded-lg bg-white p-4 ring-1 ring-slate-200">
          <h2 className="mb-3 font-semibold">Create a workspace</h2>
          <form onSubmit={handleSubmit((v) => create.mutate(v))} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" noValidate>
            <Field label="Name" error={errors.name?.message}>
              {(id) => <input id={id} className={inputClass} {...register("name")} />}
            </Field>
            <Field label="URL slug (optional)" error={errors.slug?.message}>
              {(id) => <input id={id} className={inputClass} placeholder="acme" {...register("slug")} />}
            </Field>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Creating…" : "Create"}
            </Button>
          </form>
          {create.error && (
            <div className="mt-3">
              <Banner>{errorMessage(create.error)}</Banner>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
