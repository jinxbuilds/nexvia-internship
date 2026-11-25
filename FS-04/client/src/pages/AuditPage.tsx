import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate } from "react-router";
import { auditApi, keys } from "../api/endpoints";
import { Button, EmptyState, ErrorState, PageHeader, Spinner } from "../components/ui";
import { useWorkspace } from "../workspace/WorkspaceContext";

const ENTITY_TYPES = ["", "workspace", "member", "project", "board", "workflow", "issue", "comment", "attachment", "sprint", "webhook", "billing"] as const;
const PAGE_SIZE = 50;

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-slate-400">—</span>;
  return <pre className="max-w-md overflow-x-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(value, null, 2)}</pre>;
}

export function AuditPage() {
  const { slug, can } = useWorkspace();
  const [entityType, setEntityType] = useState("");

  const audit = useInfiniteQuery({
    queryKey: keys.audit(slug, entityType),
    queryFn: ({ pageParam }) => auditApi.list(slug, { entityType: entityType || undefined, before: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: can("audit:read"),
  });

  if (!can("audit:read")) return <Navigate to={`/w/${slug}`} replace />;
  const entries = audit.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="max-w-6xl">
      <PageHeader title="Audit log">
        <select
          aria-label="Filter by entity type"
          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
        >
          {ENTITY_TYPES.map((t) => (
            <option key={t} value={t}>
              {t === "" ? "All entities" : t}
            </option>
          ))}
        </select>
      </PageHeader>

      {audit.isPending && <Spinner />}
      {audit.error && <ErrorState error={audit.error} onRetry={() => void audit.refetch()} />}
      {audit.data && entries.length === 0 && <EmptyState title="No audit entries" />}
      {entries.length > 0 && (
        <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Who</th>
                <th className="px-3 py-2 font-medium">Action</th>
                <th className="px-3 py-2 font-medium">Changes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{new Date(e.createdAt).toLocaleString()}</td>
                  <td className="px-3 py-2">{e.actor?.name ?? <span className="text-slate-500">System</span>}</td>
                  <td className="px-3 py-2">
                    <code className="text-xs">{e.action}</code>
                    <div className="text-xs text-slate-400">
                      {e.entityType} {e.entityId.slice(0, 8)}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {e.before === null && e.after === null ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <details>
                        <summary className="cursor-pointer text-xs text-indigo-600">Before / after</summary>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <div>
                            <p className="text-xs font-medium text-slate-500">Before</p>
                            <Json value={e.before} />
                          </div>
                          <div>
                            <p className="text-xs font-medium text-slate-500">After</p>
                            <Json value={e.after} />
                          </div>
                        </div>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {audit.hasNextPage && (
        <div className="mt-3">
          <Button variant="secondary" disabled={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>
            {audit.isFetchingNextPage ? "Loading…" : "Load older entries"}
          </Button>
        </div>
      )}
    </div>
  );
}
