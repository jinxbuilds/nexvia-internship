import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { isApiError } from "../api/client";
import { instructor } from "../api/endpoints";
import type { CourseBlocker, CourseTree } from "../api/types";
import { Alert, Button, Card, ErrorState, PageSpinner, StatusBadge, cx, errorMessage } from "../components/ui";
import { formatDate } from "../lib/format";
import { CourseForm } from "./CourseForm";
import { CurriculumEditor } from "./CurriculumEditor";
import { LiveClassesPanel } from "./LiveClassesPanel";

export const courseKey = (courseId: string) => ["instructor", "course", courseId] as const;

export const PROCESSING_POLL_MS = 5000;

/** True while any video in the course is waiting for or in transcoding. */
export const hasPendingVideo = (course: CourseTree | undefined) =>
  course?.sections.some((s) => s.lessons.some((l) => l.video?.status === "UPLOADED" || l.video?.status === "PROCESSING")) ?? false;

export function CourseBuilderPage() {
  const { courseId = "" } = useParams();
  const course = useQuery({
    queryKey: courseKey(courseId),
    queryFn: () => instructor.course(courseId),
    // Poll while a video is being transcoded, so its status updates without a reload.
    refetchInterval: (query) => (hasPendingVideo(query.state.data) ? PROCESSING_POLL_MS : false),
  });

  if (course.isPending) return <PageSpinner />;
  if (course.isError) return <ErrorState error={course.error} onRetry={() => course.refetch()} />;
  return <Builder course={course.data} />;
}

function Builder({ course }: { course: CourseTree }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"curriculum" | "details" | "live">(course.sections.length ? "curriculum" : "details");
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const locked = course.status === "PENDING_REVIEW";
  const canSubmit = course.status === "DRAFT" || course.status === "REJECTED";
  const canDelete = canSubmit && course._count.enrollments === 0;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: courseKey(course.id) }),
      queryClient.invalidateQueries({ queryKey: ["instructor", "courses"] }),
    ]);

  const submit = useMutation({ mutationFn: () => instructor.submit(course.id), onSuccess: refresh });
  // Readiness blockers describe the course as it was; hide them once it changes.
  const { isError: submitFailed, reset: resetSubmit } = submit;
  useEffect(() => {
    if (submitFailed) resetSubmit();
  }, [course]); // only a change of the course should clear the message
  const remove = useMutation({
    mutationFn: () => instructor.deleteCourse(course.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: courseKey(course.id) });
      await queryClient.invalidateQueries({ queryKey: ["instructor", "courses"] });
      navigate("/teach", { replace: true });
    },
  });

  const blockers = isApiError(submit.error, "COURSE_INCOMPLETE") ? ((submit.error.details as CourseBlocker[] | undefined) ?? []) : [];

  return (
    <div>
      <Link to="/teach" className="text-sm text-indigo-700 hover:underline">
        ← My courses
      </Link>
      <div className="mt-2 mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{course.title}</h1>
        <StatusBadge status={course.status} />
        <div className="ml-auto flex flex-wrap gap-2">
          {course.sections.length > 0 && (
            <Link to={`/learn/${course.id}`} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50">
              Preview
            </Link>
          )}
          {canDelete && (
            <Button
              variant="secondary"
              busy={remove.isPending}
              onClick={() => {
                if (window.confirm(`Delete "${course.title}"? This cannot be undone.`)) remove.mutate();
              }}
            >
              Delete
            </Button>
          )}
          {canSubmit && (
            <Button busy={submit.isPending} onClick={() => submit.mutate()}>
              {course.status === "REJECTED" ? "Resubmit for review" : "Submit for review"}
            </Button>
          )}
        </div>
      </div>

      <div className="mb-4 space-y-3">
        {course.status === "REJECTED" && course.rejectionReason && (
          <Alert tone="error">
            <p className="font-medium">Changes requested by the reviewer{course.reviewedAt ? ` on ${formatDate(course.reviewedAt)}` : ""}:</p>
            <p className="mt-1 whitespace-pre-line">{course.rejectionReason}</p>
          </Alert>
        )}
        {locked && <Alert tone="warning">This course is waiting for review. Editing is locked until an admin approves or rejects it.</Alert>}
        {course.status === "PUBLISHED" && <Alert tone="info">This course is published. Changes you make are visible to students straight away.</Alert>}
        {submit.isError && (
          <Alert tone="error">
            <p className="font-medium">{errorMessage(submit.error)}</p>
            {blockers.length > 0 && (
              <ul className="mt-1 list-disc pl-5">
                {blockers.map((b, i) => (
                  <li key={i}>{b.message}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        {submit.isSuccess && course.status === "PENDING_REVIEW" && <Alert tone="success">Submitted. An admin will review your course.</Alert>}
        {remove.isError && <Alert tone="error">{errorMessage(remove.error)}</Alert>}
      </div>

      <div role="tablist" className="mb-4 flex gap-1 border-b border-slate-200">
        {(["curriculum", "details", "live"] as const).map((t) => (
          <button
            key={t}
            role="tab"
            type="button"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cx("-mb-px border-b-2 px-4 py-2 text-sm font-medium", tab === t ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-600 hover:text-slate-900")}
          >
            {t === "curriculum" ? "Curriculum" : t === "details" ? "Course details" : "Live classes"}
          </button>
        ))}
      </div>

      {tab === "details" ? (
        <Card className="max-w-3xl p-6">
          <CourseForm
            key={course.id}
            initial={course}
            submitLabel="Save details"
            disabled={locked}
            error={detailsError}
            onSubmit={async (fields) => {
              setDetailsError(null);
              try {
                await instructor.updateCourse(course.id, fields);
                await refresh();
                return true;
              } catch (err) {
                setDetailsError(errorMessage(err));
                return false;
              }
            }}
          />
        </Card>
      ) : tab === "live" ? (
        <LiveClassesPanel course={course} />
      ) : (
        <CurriculumEditor course={course} locked={locked} />
      )}
    </div>
  );
}
