import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { catalog } from "../api/endpoints";
import type { CourseDetail } from "../api/types";
import { useAuth } from "../auth/context";
import { Alert, Button, errorMessage } from "../components/ui";

const linkButton = "inline-flex w-full items-center justify-center rounded-md px-4 py-2 text-sm font-medium";

/**
 * What the enroll area shows depends on who is looking:
 * guest → log in; student → enroll / continue; paid course → not purchasable yet;
 * the course's instructor → edit; other instructors and admins → nothing to do.
 */
export function EnrollButton({ course }: { course: CourseDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const enroll = useMutation({
    mutationFn: () => catalog.enroll(course.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["course", course.slug] });
      await queryClient.invalidateQueries({ queryKey: ["enrollments"] });
      navigate(`/learn/${course.id}`);
    },
  });

  if (!user) {
    return (
      <Link to={`/login?next=${encodeURIComponent(`/courses/${course.slug}`)}`} className={`${linkButton} bg-indigo-600 text-white hover:bg-indigo-700`}>
        Log in to enroll
      </Link>
    );
  }

  if (course.viewer?.isInstructor) {
    return (
      <Link to={`/teach/courses/${course.id}`} className={`${linkButton} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}>
        Edit your course
      </Link>
    );
  }

  if (user.role !== "STUDENT") {
    return <p className="text-sm text-slate-600">Only student accounts can enroll in courses.</p>;
  }

  if (course.viewer?.enrolled) {
    return (
      <Link to={`/learn/${course.id}`} className={`${linkButton} bg-emerald-600 text-white hover:bg-emerald-700`}>
        Go to course
      </Link>
    );
  }

  if (course.priceCents > 0) {
    return (
      <div className="space-y-2">
        <Button disabled className="w-full">
          Enroll
        </Button>
        <p className="text-sm text-slate-600">Paid enrollment is available in a later release.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Button className="w-full" busy={enroll.isPending} onClick={() => enroll.mutate()}>
        Enroll for free
      </Button>
      {enroll.isError && <Alert tone="error">{errorMessage(enroll.error)}</Alert>}
    </div>
  );
}
