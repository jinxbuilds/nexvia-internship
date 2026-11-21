import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { instructor } from "../api/endpoints";
import { Card, EmptyState, ErrorState, PageHeader, PageSpinner, StatusBadge } from "../components/ui";
import { formatDate, formatPrice } from "../lib/format";

export function InstructorCoursesPage() {
  const courses = useQuery({ queryKey: ["instructor", "courses"], queryFn: instructor.courses });

  return (
    <div>
      <PageHeader title="My courses">
        <Link to="/teach/new" className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          New course
        </Link>
      </PageHeader>
      {courses.isPending ? (
        <PageSpinner />
      ) : courses.isError ? (
        <ErrorState error={courses.error} onRetry={() => courses.refetch()} />
      ) : courses.data.length === 0 ? (
        <EmptyState title="You have not created a course yet">
          <Link to="/teach/new" className="font-medium text-indigo-700 hover:underline">
            Create your first course
          </Link>
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {courses.data.map((c) => (
            <li key={c.id}>
              <Link to={`/teach/courses/${c.id}`} className="block rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500">
                <Card className="flex flex-wrap items-center gap-3 transition-shadow hover:shadow-md">
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold">{c.title}</h2>
                    <p className="text-sm text-slate-600">
                      {c._count.sections} section{c._count.sections === 1 ? "" : "s"} · {c._count.enrollments} enrolled · {formatPrice(c.priceCents)} · updated{" "}
                      {formatDate(c.updatedAt)}
                    </p>
                    {c.status === "REJECTED" && c.rejectionReason && (
                      <p className="mt-1 line-clamp-2 text-sm text-red-700">Rejected: {c.rejectionReason}</p>
                    )}
                  </div>
                  <StatusBadge status={c.status} />
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
