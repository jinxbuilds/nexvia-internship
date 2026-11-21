import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { admin } from "../api/endpoints";
import type { ReviewCourse } from "../api/types";
import { LessonIcon } from "../components/LessonIcon";
import { Alert, Badge, Button, Card, ErrorState, Field, PageSpinner, StatusBadge, Textarea, errorMessage } from "../components/ui";
import { formatBytes, formatDuration, formatPrice, levelLabel } from "../lib/format";

export function ReviewCoursePage() {
  const { courseId = "" } = useParams();
  const course = useQuery({ queryKey: ["admin", "course", courseId], queryFn: () => admin.course(courseId) });

  if (course.isPending) return <PageSpinner />;
  if (course.isError) return <ErrorState error={course.error} onRetry={() => course.refetch()} />;
  return <Review course={course.data} />;
}

function Review({ course }: { course: ReviewCourse }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const pending = course.status === "PENDING_REVIEW";

  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ["admin"] });
    navigate("/admin/review");
  };
  const approve = useMutation({ mutationFn: () => admin.approve(course.id), onSuccess: done });
  const reject = useMutation({ mutationFn: () => admin.reject(course.id, reason.trim()), onSuccess: done });
  const reasonValid = reason.trim().length >= 10;

  function onReject(e: FormEvent) {
    e.preventDefault();
    if (reasonValid) reject.mutate();
  }

  return (
    <div>
      <Link to="/admin/review" className="text-sm text-indigo-700 hover:underline">
        ← Review queue
      </Link>
      <div className="mt-2 mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{course.title}</h1>
        <StatusBadge status={course.status} />
        <Link to={`/learn/${course.id}`} className="ml-auto rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50">
          Preview as learner
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <div className="mb-2 flex flex-wrap gap-2">
              <Badge className="bg-indigo-50 text-indigo-700">{course.category}</Badge>
              <Badge>{levelLabel[course.level]}</Badge>
              <Badge>{formatPrice(course.priceCents)}</Badge>
            </div>
            {course.subtitle && <p className="text-slate-700">{course.subtitle}</p>}
            <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{course.description}</p>
            <p className="mt-3 text-sm text-slate-500">Instructor: {course.instructor.name}</p>
          </Card>

          {course.sections.map((s, si) => (
            <Card key={s.id} className="p-0">
              <h2 className="border-b border-slate-200 px-4 py-2 font-medium">
                Section {si + 1}: {s.title}
              </h2>
              <ul className="divide-y divide-slate-100">
                {s.lessons.map((l) => (
                  <li key={l.id} className="space-y-2 px-4 py-3 text-sm">
                    <div className="flex items-center gap-2">
                      <LessonIcon type={l.type} />
                      <span className="flex-1 font-medium">{l.title}</span>
                      {l.type === "VIDEO" && (
                        <span className="text-slate-500">
                          {l.video ? `${l.video.originalName} · ${formatBytes(l.video.sizeBytes)}` : "no video"}
                          {l.durationSeconds ? ` · ${formatDuration(l.durationSeconds)}` : ""}
                        </span>
                      )}
                    </div>
                    {l.type === "TEXT" && <p className="line-clamp-3 whitespace-pre-line text-slate-600">{l.textContent}</p>}
                    {l.type === "QUIZ" && l.quiz && (
                      <details className="rounded-md bg-slate-50 p-2">
                        <summary className="cursor-pointer text-slate-700">
                          {l.quiz.questions.length} question{l.quiz.questions.length === 1 ? "" : "s"} · pass mark {l.quiz.passingScore}% (answers shown)
                        </summary>
                        <ol className="mt-2 list-decimal space-y-2 pl-5">
                          {l.quiz.questions.map((q) => (
                            <li key={q.id}>
                              {q.prompt}
                              <ul className="mt-1 space-y-0.5">
                                {q.options.map((o) => (
                                  <li key={o.id} className={o.isCorrect ? "font-medium text-emerald-700" : "text-slate-600"}>
                                    {o.isCorrect ? "✓" : "·"} {o.text}
                                  </li>
                                ))}
                              </ul>
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card className="space-y-3">
            <h2 className="font-semibold">Decision</h2>
            {!pending ? (
              <p className="text-sm text-slate-600">This course is not waiting for review.</p>
            ) : rejecting ? (
              <form onSubmit={onReject} className="space-y-3">
                <Field label="Reason for the instructor" error={reason && !reasonValid ? "At least 10 characters" : undefined}>
                  <Textarea rows={5} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} autoFocus />
                </Field>
                <div className="flex gap-2">
                  <Button type="submit" variant="danger" busy={reject.isPending} disabled={!reasonValid}>
                    Reject course
                  </Button>
                  <Button variant="ghost" onClick={() => setRejecting(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-col gap-2">
                <Button busy={approve.isPending} onClick={() => approve.mutate()}>
                  Approve and publish
                </Button>
                <Button variant="secondary" onClick={() => setRejecting(true)}>
                  Reject with reason…
                </Button>
              </div>
            )}
            {(approve.isError || reject.isError) && <Alert tone="error">{errorMessage(approve.error ?? reject.error)}</Alert>}
          </Card>
        </aside>
      </div>
    </div>
  );
}
