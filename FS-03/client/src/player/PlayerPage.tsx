import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { learn } from "../api/endpoints";
import type { LessonContent, PlayerCourse, PlayerLesson } from "../api/types";
import { useAuth } from "../auth/context";
import { LessonIcon } from "../components/LessonIcon";
import { Alert, Button, EmptyState, ErrorState, PageSpinner, ProgressBar, cx, errorMessage } from "../components/ui";
import { formatDuration } from "../lib/format";
import { CertificateBanner } from "../learn/CertificateAction";
import { QuizLesson } from "./QuizLesson";
import { TextLesson } from "./TextLesson";
import { VideoLesson } from "./VideoLesson";

function flatten(course: PlayerCourse): PlayerLesson[] {
  return course.sections.flatMap((s) => s.lessons);
}

export function PlayerPage() {
  const { courseId = "", lessonId } = useParams();
  const player = useQuery({ queryKey: ["player", courseId], queryFn: () => learn.player(courseId) });

  if (player.isPending) return <PageSpinner />;
  if (player.isError) {
    return (
      <div>
        <ErrorState error={player.error} onRetry={() => player.refetch()} />
        <p className="text-center text-sm">
          <Link to="/" className="text-indigo-700 hover:underline">
            Back to the catalog
          </Link>
        </p>
      </div>
    );
  }

  const lessons = flatten(player.data);
  if (lessons.length === 0) return <EmptyState title="This course has no lessons yet" />;
  if (!lessonId || !lessons.some((l) => l.id === lessonId)) {
    const start = lessons.find((l) => !l.completedAt) ?? lessons[0]!;
    return <Navigate to={`/learn/${courseId}/${start.id}`} replace />;
  }
  return <Player course={player.data} lessons={lessons} lessonId={lessonId} />;
}

function Player({ course, lessons, lessonId }: { course: PlayerCourse; lessons: PlayerLesson[]; lessonId: string }) {
  const { user } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isLearner = course.viewer === "ENROLLED";
  const index = lessons.findIndex((l) => l.id === lessonId);
  const prev = lessons[index - 1];
  const next = lessons[index + 1];
  const backTo = user?.role === "INSTRUCTOR" ? `/teach/courses/${course.id}` : user?.role === "ADMIN" ? `/admin/review/${course.id}` : "/my-learning";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link to={backTo} className="text-sm text-indigo-700 hover:underline">
          ← {user?.role === "STUDENT" ? "My learning" : "Back"}
        </Link>
        <h1 className="flex-1 text-xl font-semibold">{course.title}</h1>
        <Button variant="secondary" className="lg:hidden" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen((o) => !o)}>
          {sidebarOpen ? "Hide lessons" : "Show lessons"}
        </Button>
      </div>
      {isLearner && course.progress?.percent === 100 && <CertificateBanner courseId={course.id} />}
      {!isLearner && (
        <div className="mb-4">
          <Alert tone="info">Preview mode: you are viewing this course as its {course.viewer === "OWNER" ? "instructor" : "reviewer"}. Progress is not recorded.</Alert>
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[18rem_1fr]">
        <aside className={cx(sidebarOpen ? "block" : "hidden", "lg:block")}>
          <LessonSidebar course={course} activeId={lessonId} onNavigate={() => setSidebarOpen(false)} />
        </aside>
        <section className="min-w-0">
          <LessonPane key={lessonId} lessonId={lessonId} courseId={course.id} isLearner={isLearner} />
          <nav aria-label="Lesson navigation" className="mt-6 flex justify-between gap-3">
            {prev ? (
              <Link to={`/learn/${course.id}/${prev.id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">
                ← {prev.title}
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link to={`/learn/${course.id}/${next.id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">
                {next.title} →
              </Link>
            )}
          </nav>
        </section>
      </div>
    </div>
  );
}

function LessonSidebar({ course, activeId, onNavigate }: { course: PlayerCourse; activeId: string; onNavigate: () => void }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      {course.progress && (
        <div className="space-y-1 border-b border-slate-200 p-4">
          <ProgressBar value={course.progress.percent} label="Course progress" />
          <p className="text-xs text-slate-600">
            {course.progress.percent}% · {course.progress.completedLessons} of {course.progress.totalLessons} lessons
          </p>
        </div>
      )}
      <nav aria-label="Lessons">
        {course.sections.map((s) => (
          <div key={s.id}>
            <h2 className="bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600">{s.title}</h2>
            <ul>
              {s.lessons.map((l) => (
                <li key={l.id}>
                  <Link
                    to={`/learn/${course.id}/${l.id}`}
                    onClick={onNavigate}
                    aria-current={l.id === activeId ? "page" : undefined}
                    className={cx("flex items-center gap-2 px-4 py-2 text-sm", l.id === activeId ? "bg-indigo-50 font-medium text-indigo-800" : "hover:bg-slate-50")}
                  >
                    <LessonIcon type={l.type} />
                    <span className="flex-1">{l.title}</span>
                    {l.completedAt ? (
                      <span className="text-emerald-600" aria-label="Completed" title="Completed">
                        ✓
                      </span>
                    ) : (
                      l.durationSeconds != null && l.type === "VIDEO" && <span className="text-xs text-slate-500">{formatDuration(l.durationSeconds)}</span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

function LessonPane({ lessonId, courseId, isLearner }: { lessonId: string; courseId: string; isLearner: boolean }) {
  // Always fetched fresh so the resume position and completion are current.
  const lesson = useQuery({ queryKey: ["lesson", lessonId], queryFn: () => learn.lesson(lessonId), staleTime: 0 });
  if (lesson.isPending) return <PageSpinner />;
  if (lesson.isError) return <ErrorState error={lesson.error} onRetry={() => lesson.refetch()} />;
  const l = lesson.data;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-slate-500">{l.section.title}</p>
        <h2 className="text-2xl font-semibold">{l.title}</h2>
      </div>
      {l.type === "VIDEO" && <VideoLesson lesson={l} isLearner={isLearner} />}
      {l.type === "TEXT" && <TextLesson content={l.textContent} />}
      {l.type === "QUIZ" && <QuizLesson lessonId={l.id} courseId={courseId} isLearner={isLearner} />}
      {l.type === "VIDEO" && l.textContent?.trim() && <TextLesson content={l.textContent} />}
      {isLearner && l.type !== "QUIZ" && <CompleteButton lesson={l} courseId={courseId} />}
      {isLearner && l.type === "QUIZ" && l.progress.completedAt && <Alert tone="success">You have passed this quiz.</Alert>}
    </div>
  );
}

function CompleteButton({ lesson, courseId }: { lesson: LessonContent; courseId: string }) {
  const queryClient = useQueryClient();
  const complete = useMutation({
    mutationFn: () => learn.complete(lesson.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["lesson", lesson.id] });
      void queryClient.invalidateQueries({ queryKey: ["player", courseId] });
      void queryClient.invalidateQueries({ queryKey: ["enrollments"] });
    },
  });

  if (lesson.progress.completedAt) {
    return <Alert tone="success">Lesson completed.</Alert>;
  }
  return (
    <div className="space-y-2">
      <Button busy={complete.isPending} onClick={() => complete.mutate()}>
        Mark as complete
      </Button>
      {complete.isError && <Alert tone="error">{errorMessage(complete.error)}</Alert>}
    </div>
  );
}
