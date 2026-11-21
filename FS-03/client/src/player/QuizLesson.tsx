import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { learn } from "../api/endpoints";
import type { AttemptResult, StudentQuiz } from "../api/types";
import { Alert, Button, Card, ErrorState, PageSpinner, errorMessage } from "../components/ui";

const typeHint = { SINGLE: "Choose one answer", MULTIPLE: "Choose all that apply", TRUE_FALSE: "True or false" } as const;

/**
 * Quiz taking. The server grades the attempt and returns the score and
 * pass/fail only, so the result never reveals which answers were right.
 */
export function QuizLesson({ lessonId, courseId, isLearner }: { lessonId: string; courseId: string; isLearner: boolean }) {
  const quiz = useQuery({ queryKey: ["quiz", lessonId], queryFn: () => learn.quiz(lessonId) });
  if (quiz.isPending) return <PageSpinner />;
  if (quiz.isError) return <ErrorState error={quiz.error} onRetry={() => quiz.refetch()} />;
  return <QuizForm key={quiz.data.id} quiz={quiz.data} courseId={courseId} isLearner={isLearner} />;
}

function QuizForm({ quiz, courseId, isLearner }: { quiz: StudentQuiz; courseId: string; isLearner: boolean }) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<AttemptResult | null>(null);

  const submit = useMutation({
    mutationFn: () => learn.submitAttempt(quiz.lessonId, quiz.questions.map((q) => ({ questionId: q.id, optionIds: selected[q.id] ?? [] }))),
    onSuccess: (attempt) => {
      setResult(attempt);
      void queryClient.invalidateQueries({ queryKey: ["quiz", quiz.lessonId] });
      void queryClient.invalidateQueries({ queryKey: ["player", courseId] });
      void queryClient.invalidateQueries({ queryKey: ["lesson", quiz.lessonId] });
      void queryClient.invalidateQueries({ queryKey: ["enrollments"] });
    },
  });

  const answered = quiz.questions.filter((q) => (selected[q.id]?.length ?? 0) > 0).length;
  const allAnswered = answered === quiz.questions.length;

  function choose(questionId: string, optionId: string, multiple: boolean, checked: boolean) {
    setSelected((prev) => {
      const current = prev[questionId] ?? [];
      const next = multiple ? (checked ? [...current, optionId] : current.filter((id) => id !== optionId)) : [optionId];
      return { ...prev, [questionId]: next };
    });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (allAnswered && isLearner) submit.mutate();
  }

  if (result) {
    return (
      <Card className="space-y-4 text-center">
        <p className="text-sm uppercase tracking-wide text-slate-500">Your result</p>
        <p className="text-5xl font-semibold" data-testid="quiz-score">
          {result.score}%
        </p>
        <p className="text-slate-600">
          {result.correctCount} of {result.totalQuestions} correct · pass mark {result.passingScore}%
        </p>
        {result.passed ? (
          <Alert tone="success">Passed! This lesson is now complete.</Alert>
        ) : (
          <Alert tone="error">Not passed yet. Review the lesson material and try again.</Alert>
        )}
        <Button
          variant="secondary"
          onClick={() => {
            setResult(null);
            setSelected({});
          }}
        >
          {result.passed ? "Take the quiz again" : "Try again"}
        </Button>
      </Card>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" aria-label="Quiz">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>
          {quiz.questions.length} question{quiz.questions.length === 1 ? "" : "s"} · pass mark {quiz.passingScore}%
        </span>
        {quiz.bestAttempt && (
          <span>
            Best score so far: <strong>{quiz.bestAttempt.score}%</strong> {quiz.bestAttempt.passed ? "(passed)" : ""}
          </span>
        )}
      </div>
      {!isLearner && <Alert tone="info">Preview: only enrolled students can submit this quiz.</Alert>}
      {quiz.questions.map((q, index) => {
        const multiple = q.type === "MULTIPLE";
        return (
          <fieldset key={q.id} className="rounded-lg border border-slate-200 bg-white p-4">
            <legend className="px-1 font-medium">
              <span className="text-slate-500">{index + 1}.</span> <span>{q.prompt}</span>
            </legend>
            <p className="mb-2 text-xs text-slate-500">{typeHint[q.type]}</p>
            <div className="space-y-2">
              {q.options.map((o) => (
                <label key={o.id} className="flex cursor-pointer items-center gap-3 rounded-md border border-slate-200 px-3 py-2 hover:bg-slate-50">
                  <input
                    type={multiple ? "checkbox" : "radio"}
                    name={q.id}
                    value={o.id}
                    checked={selected[q.id]?.includes(o.id) ?? false}
                    onChange={(e) => choose(q.id, o.id, multiple, e.target.checked)}
                    disabled={!isLearner}
                  />
                  <span>{o.text}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
      {submit.isError && <Alert tone="error">{errorMessage(submit.error)}</Alert>}
      {isLearner && (
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!allAnswered} busy={submit.isPending}>
            Submit answers
          </Button>
          <span className="text-sm text-slate-600">
            {answered} of {quiz.questions.length} answered
          </span>
        </div>
      )}
    </form>
  );
}
