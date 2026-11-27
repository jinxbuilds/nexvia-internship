import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { learn } from "../api/endpoints";
import type { MyEnrollment } from "../api/types";
import { Badge, Card, EmptyState, ErrorState, PageHeader, PageSpinner, ProgressBar } from "../components/ui";
import { levelLabel } from "../lib/format";
import { CertificateDownload } from "./CertificateAction";

export function DashboardPage() {
  const enrollments = useQuery({ queryKey: ["enrollments"], queryFn: learn.enrollments });

  return (
    <div>
      <PageHeader title="My learning" />
      {enrollments.isPending ? (
        <PageSpinner />
      ) : enrollments.isError ? (
        <ErrorState error={enrollments.error} onRetry={() => enrollments.refetch()} />
      ) : enrollments.data.length === 0 ? (
        <EmptyState title="You are not enrolled in any course yet">
          <Link to="/" className="font-medium text-indigo-700 hover:underline">
            Browse the catalog
          </Link>
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {enrollments.data.map((e) => (
            <li key={e.id}>
              <EnrollmentCard enrollment={e} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EnrollmentCard({ enrollment: e }: { enrollment: MyEnrollment }) {
  const { percent, completedLessons, totalLessons } = e.progress;
  const done = totalLessons > 0 && percent === 100;
  const started = completedLessons > 0;
  const continueTo = e.resumeLessonId ? `/learn/${e.course.id}/${e.resumeLessonId}` : `/learn/${e.course.id}`;

  return (
    <Card className="flex h-full flex-col">
      <div className="mb-2 flex flex-wrap gap-2">
        <Badge className="bg-indigo-50 text-indigo-700">{e.course.category}</Badge>
        <Badge>{levelLabel[e.course.level]}</Badge>
        {done && <Badge className="bg-emerald-100 text-emerald-800">Completed</Badge>}
      </div>
      <h2 className="font-semibold">{e.course.title}</h2>
      <p className="text-sm text-slate-600">{e.course.instructor.name}</p>
      <div className="mt-auto space-y-2 pt-4">
        <ProgressBar value={percent} label={`${e.course.title} progress`} />
        <p className="text-sm text-slate-600">
          {percent}% complete · {completedLessons} of {totalLessons} lessons
        </p>
        {e.certificate && <CertificateDownload certificate={e.certificate} />}
        <Link
          to={continueTo}
          className="inline-flex w-full items-center justify-center rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          {done ? "Review course" : started ? "Continue where you left off" : "Start course"}
        </Link>
      </div>
    </Card>
  );
}
