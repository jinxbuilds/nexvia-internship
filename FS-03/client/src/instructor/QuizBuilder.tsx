import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useFieldArray, useForm, useWatch, type Control, type UseFormRegister, type UseFormSetValue } from "react-hook-form";
import { z } from "zod";
import { isApiError } from "../api/client";
import { instructor } from "../api/endpoints";
import type { InstructorQuiz, QuestionType } from "../api/types";
import { Alert, Button, ErrorState, Field, Input, PageSpinner, Select, errorMessage } from "../components/ui";

// Same rules as the server's saveQuizSchema, so most mistakes are caught before saving.
const optionSchema = z.object({ text: z.string().trim().min(1, "Enter the option text").max(500), isCorrect: z.boolean() });
const questionSchema = z
  .object({
    type: z.enum(["SINGLE", "MULTIPLE", "TRUE_FALSE"]),
    prompt: z.string().trim().min(1, "Enter the question").max(1000),
    options: z.array(optionSchema).min(2, "Add at least two options").max(10, "At most 10 options"),
  })
  .superRefine((q, ctx) => {
    const correct = q.options.filter((o) => o.isCorrect).length;
    if (q.type !== "MULTIPLE" && correct !== 1) ctx.addIssue({ code: "custom", path: ["options"], message: "Mark exactly one option as correct" });
    if (q.type === "MULTIPLE" && correct < 1) ctx.addIssue({ code: "custom", path: ["options"], message: "Mark at least one option as correct" });
  });
const quizSchema = z.object({
  passingScore: z.number({ error: "Enter a number" }).int().min(0, "0–100").max(100, "0–100"),
  questions: z.array(questionSchema).min(1, "Add at least one question").max(100),
});
type QuizValues = z.infer<typeof quizSchema>;

const typeLabels: Record<QuestionType, string> = { SINGLE: "Single choice", MULTIPLE: "Multiple choice", TRUE_FALSE: "True / false" };
const trueFalse = () => [
  { text: "True", isCorrect: true },
  { text: "False", isCorrect: false },
];
const blankQuestion = (): QuizValues["questions"][number] => ({
  type: "SINGLE",
  prompt: "",
  options: [
    { text: "", isCorrect: true },
    { text: "", isCorrect: false },
  ],
});

function toValues(quiz: InstructorQuiz | null): QuizValues {
  return {
    passingScore: quiz?.passingScore ?? 70,
    questions: quiz?.questions.map((q) => ({ type: q.type, prompt: q.prompt, options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) })) ?? [],
  };
}

export function QuizBuilder({ lessonId, locked, onSaved }: { lessonId: string; locked: boolean; onSaved: () => Promise<unknown> }) {
  // A quiz lesson without saved questions has no quiz row yet (404), which is an empty quiz here.
  const quiz = useQuery({
    queryKey: ["instructor", "quiz", lessonId],
    queryFn: () => instructor.quiz(lessonId).catch((err) => (isApiError(err, "NOT_FOUND") ? null : Promise.reject(err))),
  });
  if (quiz.isPending) return <PageSpinner />;
  if (quiz.isError) return <ErrorState error={quiz.error} onRetry={() => quiz.refetch()} />;
  return <QuizForm lessonId={lessonId} initial={toValues(quiz.data)} locked={locked} onSaved={onSaved} refetch={() => quiz.refetch()} />;
}

function QuizForm({
  lessonId,
  initial,
  locked,
  onSaved,
  refetch,
}: {
  lessonId: string;
  initial: QuizValues;
  locked: boolean;
  onSaved: () => Promise<unknown>;
  refetch: () => Promise<unknown>;
}) {
  const [saved, setSaved] = useState(false);
  const {
    control,
    register,
    handleSubmit,
    setValue,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<QuizValues>({ resolver: zodResolver(quizSchema), defaultValues: initial });
  const questions = useFieldArray({ control, name: "questions" });

  const submit = handleSubmit(async (values) => {
    setSaved(false);
    try {
      await instructor.saveQuiz(lessonId, values);
      reset(values);
      setSaved(true);
      await Promise.all([onSaved(), refetch()]);
    } catch (err) {
      setError("root", { message: errorMessage(err) });
    }
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h4 className="font-medium">Quiz questions</h4>
        <div className="w-32">
          <Field label="Pass mark (%)" error={errors.passingScore?.message}>
            <Input type="number" min={0} max={100} disabled={locked} {...register("passingScore", { valueAsNumber: true })} />
          </Field>
        </div>
      </div>
      <p className="text-xs text-slate-500">Saving replaces all questions. Earlier student attempts keep the score they were graded with.</p>
      {errors.root && <Alert tone="error">{errors.root.message}</Alert>}
      {errors.questions?.root?.message && <Alert tone="error">{errors.questions.root.message}</Alert>}
      {errors.questions?.message && <Alert tone="error">{errors.questions.message}</Alert>}

      <fieldset disabled={locked} className="space-y-4">
        <ol className="space-y-4">
          {questions.fields.map((field, index) => (
            <li key={field.id} className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <QuestionEditor index={index} control={control} register={register} setValue={setValue} errors={errors.questions?.[index]} onRemove={() => questions.remove(index)} locked={locked} />
            </li>
          ))}
        </ol>
        {!locked && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => questions.append(blankQuestion())}>
              Add question
            </Button>
            <Button type="submit" busy={isSubmitting} disabled={!isDirty}>
              Save quiz
            </Button>
            {saved && !isDirty && <span className="self-center text-sm text-emerald-700">Quiz saved</span>}
          </div>
        )}
      </fieldset>
    </form>
  );
}

type QuestionErrors = {
  prompt?: { message?: string };
  options?: { message?: string; root?: { message?: string } } & Record<number, { text?: { message?: string } } | undefined>;
};

function QuestionEditor({
  index,
  control,
  register,
  setValue,
  errors,
  onRemove,
  locked,
}: {
  index: number;
  control: Control<QuizValues>;
  register: UseFormRegister<QuizValues>;
  setValue: UseFormSetValue<QuizValues>;
  errors: QuestionErrors | undefined;
  onRemove: () => void;
  locked: boolean;
}) {
  const options = useFieldArray({ control, name: `questions.${index}.options` });
  const type = useWatch({ control, name: `questions.${index}.type` });
  const values = useWatch({ control, name: `questions.${index}.options` });
  const multiple = type === "MULTIPLE";
  const fixed = type === "TRUE_FALSE";

  function changeType(next: QuestionType) {
    setValue(`questions.${index}.type`, next, { shouldDirty: true });
    if (next === "TRUE_FALSE") {
      options.replace(trueFalse());
    } else if (type === "TRUE_FALSE") {
      options.replace(blankQuestion().options);
    } else if (next === "SINGLE") {
      // Keep only the first correct option when going from multiple to single choice.
      const first = values.findIndex((o) => o.isCorrect);
      values.forEach((_, i) => setValue(`questions.${index}.options.${i}.isCorrect`, i === Math.max(first, 0), { shouldDirty: true }));
    }
  }

  function markCorrect(optionIndex: number, checked: boolean) {
    if (multiple) {
      setValue(`questions.${index}.options.${optionIndex}.isCorrect`, checked, { shouldDirty: true, shouldValidate: true });
    } else {
      values.forEach((_, i) => setValue(`questions.${index}.options.${i}.isCorrect`, i === optionIndex, { shouldDirty: true, shouldValidate: true }));
    }
  }

  const optionsError = errors?.options?.root?.message ?? errors?.options?.message;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-2">
        <span className="pt-2 text-sm font-medium text-slate-500">Q{index + 1}</span>
        <div className="min-w-48 flex-1">
          <Input aria-label={`Question ${index + 1}`} placeholder="Question" {...register(`questions.${index}.prompt`)} />
          {errors?.prompt?.message && <span className="text-xs text-red-600">{errors.prompt.message}</span>}
        </div>
        <div className="w-44 shrink-0">
          <Select aria-label={`Question ${index + 1} type`} value={type} onChange={(e) => changeType(e.target.value as QuestionType)}>
            {Object.entries(typeLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        {!locked && (
          <Button variant="ghost" onClick={onRemove} aria-label={`Remove question ${index + 1}`}>
            Remove
          </Button>
        )}
      </div>
      <p className="text-xs text-slate-500">{multiple ? "Tick every correct option." : "Select the correct option."}</p>
      <ul className="space-y-2">
        {options.fields.map((field, i) => (
          <li key={field.id} className="flex items-center gap-2">
            <input
              type={multiple ? "checkbox" : "radio"}
              name={`correct-${index}`}
              aria-label={`Question ${index + 1} option ${i + 1} is correct`}
              checked={values[i]?.isCorrect ?? false}
              onChange={(e) => markCorrect(i, e.target.checked)}
            />
            <div className="flex-1">
              <Input aria-label={`Question ${index + 1} option ${i + 1}`} placeholder={`Option ${i + 1}`} readOnly={fixed} {...register(`questions.${index}.options.${i}.text`)} />
              {errors?.options?.[i]?.text?.message && <span className="text-xs text-red-600">{errors.options[i]!.text!.message}</span>}
            </div>
            {!fixed && !locked && options.fields.length > 2 && (
              <Button variant="ghost" onClick={() => options.remove(i)} aria-label={`Remove option ${i + 1}`}>
                ✕
              </Button>
            )}
          </li>
        ))}
      </ul>
      {optionsError && <span className="block text-xs text-red-600">{optionsError}</span>}
      {!fixed && !locked && options.fields.length < 10 && (
        <Button variant="ghost" onClick={() => options.append({ text: "", isCorrect: false })}>
          + Add option
        </Button>
      )}
    </div>
  );
}
