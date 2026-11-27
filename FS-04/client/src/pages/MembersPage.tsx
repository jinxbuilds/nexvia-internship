import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";
import { keys, workspaceApi } from "../api/endpoints";
import type { Member, Role } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { ApiErrorBanner } from "../components/ApiErrorBanner";
import { Button, ErrorState, Field, formatDate, inputClass, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

const ROLES: Role[] = ["OWNER", "ADMIN", "MEMBER", "VIEWER"];

const addSchema = z.object({
  email: z.string().trim().min(1, "Email is required").pipe(z.email("Enter a valid email")),
  role: z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]),
});
type AddValues = z.infer<typeof addSchema>;

export function MembersPage() {
  const { slug, workspace, can } = useWorkspace();
  const { user, refresh } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const members = useQuery({ queryKey: keys.members(slug), queryFn: () => workspaceApi.members(slug) });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddValues>({ resolver: zodResolver(addSchema), defaultValues: { email: "", role: "MEMBER" } });

  const canManage = can("member:manage");
  const isOwner = workspace.role === "OWNER";
  // Mirrors the server rules: only owners may grant or change OWNER.
  const assignableRoles = isOwner ? ROLES : ROLES.filter((r) => r !== "OWNER");

  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.members(slug) });
  const onError = (e: unknown) => setError(e);

  const add = useMutation({
    mutationFn: (v: AddValues) => workspaceApi.addMember(slug, v),
    onSuccess: () => {
      reset({ email: "", role: "MEMBER" });
      setError(null);
      return invalidate();
    },
    onError,
  });
  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) => workspaceApi.changeRole(slug, userId, role),
    onSuccess: () => {
      setError(null);
      return Promise.all([invalidate(), queryClient.invalidateQueries({ queryKey: keys.workspace(slug) })]);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => workspaceApi.removeMember(slug, userId),
    onSuccess: async (_data, userId) => {
      setError(null);
      if (userId === user?.id) {
        await refresh();
        navigate("/", { replace: true });
        return;
      }
      await invalidate();
    },
    onError,
  });

  const canEditRow = (m: Member) => canManage && (isOwner || m.role !== "OWNER");

  return (
    <div className="max-w-4xl">
      <PageHeader title="Members" />
      {error != null && (
        <div className="mb-3">
          <ApiErrorBanner error={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {canManage && (
        <form
          onSubmit={handleSubmit((v) => add.mutate(v))}
          className="mb-6 grid gap-3 rounded-lg bg-white p-4 ring-1 ring-slate-200 sm:grid-cols-[1fr_10rem_auto] sm:items-end"
          noValidate
        >
          <Field label="Add a registered user by email" error={errors.email?.message}>
            {(id) => <input id={id} type="email" className={inputClass} placeholder="name@company.com" {...register("email")} />}
          </Field>
          <Field label="Role">
            {(id) => (
              <select id={id} className={inputClass} {...register("role")}>
                {assignableRoles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button type="submit" disabled={add.isPending}>
            {add.isPending ? "Adding…" : "Add member"}
          </Button>
        </form>
      )}

      {members.isPending && <Spinner />}
      {members.error && <ErrorState error={members.error} onRetry={() => void members.refetch()} />}
      {members.data && (
        <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Email</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Joined</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.data.data.map((m) => {
                const self = m.userId === user?.id;
                return (
                  <tr key={m.userId}>
                    <td className="px-4 py-2 font-medium">
                      {m.name} {self && <span className="text-xs text-slate-500">(you)</span>}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{m.email}</td>
                    <td className="px-4 py-2">
                      {canEditRow(m) ? (
                        <select
                          aria-label={`Role of ${m.name}`}
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
                          value={m.role}
                          disabled={changeRole.isPending}
                          onChange={(e) => changeRole.mutate({ userId: m.userId, role: e.target.value as Role })}
                        >
                          {assignableRoles.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        m.role
                      )}
                    </td>
                    <td className="px-4 py-2 text-slate-600">{formatDate(m.joinedAt)}</td>
                    <td className="px-4 py-2 text-right">
                      {(self || canEditRow(m)) && (
                        <Button
                          variant="ghost"
                          className="text-red-600"
                          disabled={remove.isPending}
                          onClick={() => {
                            const question = self ? `Leave ${workspace.name}?` : `Remove ${m.name} from ${workspace.name}?`;
                            if (window.confirm(question)) remove.mutate(m.userId);
                          }}
                        >
                          {self ? "Leave" : "Remove"}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
