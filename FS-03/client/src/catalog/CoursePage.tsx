import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { catalog, live } from "../api/endpoints";
import { Badge, Card, ErrorState, PageSpinner } from "../components/ui";
import { LessonIcon } from "../components/LessonIcon";
import { formatDuration, formatPrice, levelLabel, lessonTypeLabel } from "../lib/format";
import { LIVE_REFRESH_MS, LiveSessionList } from "../live/LiveSessionList";
import { EnrollButton } from "./EnrollButton";

export function CoursePage() {
  const { slug = "" } = useParams();
  const course = useQuery({ queryKey: ["course", slug], queryFn: () => catalog.detail(slug) });

  if (course.isPending) return <PageSpinner />;
  if (course.isError) return <ErrorState error={course.error} onRetry={() => course.refetch()} />;
  const c = course.data;
  const lessonCount = c.sections.reduce((n, s) => n + s.lessons.length, 0);
  const totalSeconds = c.sections.reduce((n, s) => n + s.lessons.reduce((m, l) => m + (l.durationSeconds ?? 0), 0), 0);

  return (
    <div>
      <Link to="/" className="text-sm text-indigo-700 hover:underline">
        ← All courses
      </Link>
      <div className="mt-3 grid grid-cols-1 gap-6 md:grid-cols-3">
        <div className="md:col-span-2">
          <div className="mb-2 flex flex-wrap gap-2">
            <Badge className="bg-indigo-50 text-indigo-700">{c.category}</Badge>
            <Badge>{levelLabel[c.level]}</Badge>
          </div>
          <h1 className="text-3xl font-semibold">{c.title}</h1>
          {c.subtitle && <p className="mt-2 text-lg text-slate-600">{c.subtitle}</p>}
          <p className="mt-3 text-sm text-slate-600">
            Taught by <span className="font-medium text-slate-800">{c.instructor.name}</span> · {c._count.enrollments} enrolled
          </p>
          <section className="mt-6">
            <h2 className="mb-2 text-lg font-semibold">About this course</h2>
            <p className="whitespace-pre-line text-slate-700">{c.description}</p>
          </section>

          {c.viewer?.enrolled && <CourseLiveClasses courseId={c.id} />}

          <section className="mt-8">
            <h2 className="mb-2 text-lg font-semibold">Curriculum</h2>
            <p className="mb-3 text-sm text-slate-600">
              {c.sections.length} section{c.sections.length === 1 ? "" : "s"} · {lessonCount} lesson{lessonCount === 1 ? "" : "s"}
              {totalSeconds > 0 && ` · ${formatDuration(totalSeconds)} of video`}
            </p>
            <ol className="space-y-3">
              {c.sections.map((s) => (
                <li key={s.id}>
                  <Card className="p-0">
                    <h3 className="border-b border-slate-200 px-4 py-2 font-medium">{s.title}</h3>
                    <ul className="divide-y divide-slate-100">
                      {s.lessons.map((l) => (
                        <li key={l.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                          <LessonIcon type={l.type} />
                          <span className="flex-1">{l.title}</span>
                          <span className="text-slate-500">{l.type === "VIDEO" && l.durationSeconds ? formatDuration(l.durationSeconds) : lessonTypeLabel[l.type]}</span>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <aside className="md:sticky md:top-6 md:self-start">
          <Card className="space-y-4">
            <p className="text-3xl font-semibold">{formatPrice(c.priceCents, c.currency)}</p>
            <EnrollButton course={c} />
          </Card>
        </aside>
      </div>
    </div>
  );
}

function CourseLiveClasses({ courseId }: { courseId: string }) {
  const sessions = useQuery({ queryKey: ["live", "course", courseId], queryFn: () => live.forCourse(courseId), refetchInterval: LIVE_REFRESH_MS });
  // Nothing to announce (or not loaded yet): stay out of the way.
  if (!sessions.data || sessions.data.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-2 text-lg font-semibold">Live classes</h2>
      <LiveSessionList sessions={sessions.data} />
    </section>
  );
}
