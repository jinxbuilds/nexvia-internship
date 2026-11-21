import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { AttemptResult } from "../api/types";
import { QuizLesson } from "../player/QuizLesson";
import { server } from "./server";
import { studentQuiz } from "./utils";

function renderQuiz(isLearner = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <QuizLesson lessonId="l-quiz" courseId="c-1" isLearner={isLearner} />
    </QueryClientProvider>,
  );
}

function attempt(overrides: Partial<AttemptResult>): AttemptResult {
  return {
    id: "a-1",
    score: 100,
    correctCount: 3,
    totalQuestions: 3,
    passed: true,
    createdAt: "2026-11-21T10:00:00.000Z",
    passingScore: 60,
    lessonCompleted: true,
    courseProgress: { completedLessons: 2, totalLessons: 2, percent: 100 },
    ...overrides,
  };
}

function quizApi(result: AttemptResult) {
  const submitted: unknown[] = [];
  server.use(
    http.get("/api/lessons/l-quiz/quiz", () => HttpResponse.json(studentQuiz())),
    http.post("/api/lessons/l-quiz/quiz/attempts", async ({ request }) => {
      submitted.push(await request.json());
      return HttpResponse.json(result, { status: 201 });
    }),
  );
  return submitted;
}

async function answerAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByLabelText("const"));
  await user.click(screen.getByLabelText("string"));
  await user.click(screen.getByLabelText("number"));
  await user.click(screen.getByLabelText("False"));
}

describe("quiz submit flow", () => {
  it("submits every answer and shows the score and a pass", async () => {
    const submitted = quizApi(attempt({}));
    const user = userEvent.setup();
    renderQuiz();

    await screen.findByText("Which keyword declares a constant?");
    const submit = screen.getByRole("button", { name: "Submit answers" });
    expect(submit).toBeDisabled();
    expect(screen.getByText("0 of 3 answered")).toBeInTheDocument();

    await answerAll(user);
    expect(screen.getByText("3 of 3 answered")).toBeInTheDocument();
    await user.click(submit);

    expect(await screen.findByTestId("quiz-score")).toHaveTextContent("100%");
    expect(screen.getByText("3 of 3 correct · pass mark 60%")).toBeInTheDocument();
    expect(screen.getByText("Passed! This lesson is now complete.")).toBeInTheDocument();
    expect(submitted).toEqual([
      {
        answers: [
          { questionId: "qq-single", optionIds: ["o-const"] },
          { questionId: "qq-multi", optionIds: ["o-string", "o-number"] },
          { questionId: "qq-tf", optionIds: ["o-false"] },
        ],
      },
    ]);
  });

  it("shows a fail with the score only and lets the student retry", async () => {
    quizApi(attempt({ score: 33, correctCount: 1, passed: false, lessonCompleted: false }));
    const user = userEvent.setup();
    renderQuiz();

    await screen.findByText("Which keyword declares a constant?");
    await answerAll(user);
    await user.click(screen.getByRole("button", { name: "Submit answers" }));

    expect(await screen.findByTestId("quiz-score")).toHaveTextContent("33%");
    expect(screen.getByText("Not passed yet. Review the lesson material and try again.")).toBeInTheDocument();
    // The result never says which answers were right.
    expect(screen.queryByText(/correct answer/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Submit answers" })).toBeDisabled();
    expect(screen.getByLabelText("const")).not.toBeChecked();
  });

  it("keeps a single-choice question to one answer", async () => {
    quizApi(attempt({}));
    const user = userEvent.setup();
    renderQuiz();

    await screen.findByText("Which keyword declares a constant?");
    await user.click(screen.getByLabelText("let"));
    await user.click(screen.getByLabelText("const"));
    expect(screen.getByLabelText("let")).not.toBeChecked();
    expect(screen.getByLabelText("const")).toBeChecked();
  });

  it("shows a preview without a submit button to instructors and admins", async () => {
    quizApi(attempt({}));
    renderQuiz(false);

    await screen.findByText("Which keyword declares a constant?");
    expect(screen.getByText("Preview: only enrolled students can submit this quiz.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit answers" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("const")).toBeDisabled();
  });
});
