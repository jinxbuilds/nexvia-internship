import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { admin } from "../api/endpoints";
import { Card, EmptyState, ErrorState, PageHeader, PageSpinner } from "../components/ui";
import { formatDate } from "../lib/format";

export function ReviewQueuePage() {
  const queue = useQuery({ queryKey: ["admin", "queue"], queryFn: admin.queue });

  return (
    <div>
      <PageHeader title="Review queue" />
      {queue.isPending ? (
        <PageSpinner />
      ) : queue.isError ? (
        <ErrorState error={queue.error} onRetry={() => queue.refetch()} />
      ) : queue.data.length === 0 ? (
        <EmptyState title="Nothing to review">Courses submitted by instructors appear here, oldest first.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {queue.data.map((c) => (
            <li key={c.id}>
              <Link to={`/admin/review/${c.id}`} className="block rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500">
                <Card className="flex flex-wrap items-center gap-3 transition-shadow hover:shadow-md">
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold">{c.title}</h2>
                    <p className="text-sm text-slate-600">
                      {c.instructor.name} ({c.instructor.email}) · {c.category} · {c._count.sections} section{c._count.sections === 1 ? "" : "s"}
                    </p>
                  </div>
                  <span className="text-sm text-slate-500">Submitted {formatDate(c.submittedAt)}</span>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
