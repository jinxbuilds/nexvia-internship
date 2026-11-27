import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { catalog } from "../api/endpoints";
import type { CourseDetail } from "../api/types";
import { useAuth } from "../auth/context";
import { Alert, Button, errorMessage } from "../components/ui";
import { formatPrice } from "../lib/format";
import { openRazorpayCheckout } from "../lib/razorpay";

const linkButton = "inline-flex w-full items-center justify-center rounded-md px-4 py-2 text-sm font-medium";

/**
 * What the enroll area shows depends on who is looking:
 * guest → log in; student → enroll / buy / continue;
 * the course's instructor → edit; other instructors and admins → nothing to do.
 */
export function EnrollButton({ course }: { course: CourseDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const openCourse = async () => {
    await queryClient.invalidateQueries({ queryKey: ["course", course.slug] });
    await queryClient.invalidateQueries({ queryKey: ["enrollments"] });
    navigate(`/learn/${course.id}`);
  };

  const enroll = useMutation({ mutationFn: () => catalog.enroll(course.id), onSuccess: openCourse });

  // Razorpay Checkout: the server creates the order, the student pays in Razorpay's window, and
  // the server verifies the signed result before enrolling (the webhook does the same, whichever comes first).
  const confirm = useMutation({
    mutationFn: (payment: Parameters<typeof catalog.confirmCheckout>[1]) => catalog.confirmCheckout(course.id, payment),
    onSuccess: openCourse,
  });
  const buy = useMutation({
    mutationFn: async () => {
      setNotice(null);
      const order = await catalog.checkout(course.id);
      const outcome = await openRazorpayCheckout(order);
      if (outcome.status === "paid") confirm.mutate(outcome.payment);
      else if (outcome.status === "dismissed") setNotice({ tone: "info", text: "Payment window closed. Nothing was charged." });
      else setNotice({ tone: "error", text: `Payment failed: ${outcome.reason}. Nothing was charged.` });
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
    const error = buy.error ?? confirm.error;
    return (
      <div className="space-y-2">
        <Button className="w-full" busy={buy.isPending || confirm.isPending} onClick={() => buy.mutate()}>
          Buy for {formatPrice(course.priceCents, course.currency)}
        </Button>
        <p className="text-xs text-slate-500">
          Test-mode payments only. In Razorpay's window use card 5267 3181 8797 5449 (any future expiry and any CVV), then choose Success.
        </p>
        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
        {error && <Alert tone="error">{errorMessage(error)}</Alert>}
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
