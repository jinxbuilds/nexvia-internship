import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { instructor } from "../api/endpoints";
import type { TreeLesson } from "../api/types";
import { Alert, Button, Field, Input, Textarea, errorMessage } from "../components/ui";
import { TextLesson } from "../player/TextLesson";
import { courseKey } from "./CourseBuilderPage";
import { QuizBuilder } from "./QuizBuilder";
import { VideoUpload } from "./VideoUpload";

export function LessonEditor({ lesson, courseId, locked }: { lesson: TreeLesson; courseId: string; locked: boolean }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: courseKey(courseId) });
  const remove = useMutation({ mutationFn: () => instructor.deleteLesson(lesson.id), onSuccess: refresh });

  return (
    <div className="space-y-6">
      <LessonDetailsForm lesson={lesson} locked={locked} onSaved={refresh} />
      {lesson.type === "VIDEO" && <VideoUpload lesson={lesson} locked={locked} onUploaded={refresh} />}
      {lesson.type === "QUIZ" && <QuizBuilder lessonId={lesson.id} locked={locked} onSaved={refresh} />}
      {!locked && (
        <div className="border-t border-slate-200 pt-4">
          <Button
            variant="danger"
            busy={remove.isPending}
            onClick={() => {
              if (window.confirm(`Delete lesson "${lesson.title}"?`)) remove.mutate();
            }}
          >
            Delete lesson
          </Button>
          {remove.isError && (
            <div className="mt-2">
              <Alert tone="error">{errorMessage(remove.error)}</Alert>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Duration shown as m:ss so whole seconds survive a save. */
const toMinutes = (seconds: number | null) => (seconds != null ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "");
const parseMinutes = (value: string): number => {
  const [m, s = "0"] = value.trim().split(":");
  return Number(m) * 60 + Number(s);
};

function LessonDetailsForm({ lesson, locked, onSaved }: { lesson: TreeLesson; locked: boolean; onSaved: () => Promise<unknown> }) {
  const [title, setTitle] = useState(lesson.title);
  const [text, setText] = useState(lesson.textContent ?? "");
  const [minutes, setMinutes] = useState(toMinutes(lesson.durationSeconds));
  // A video upload fills in the duration on the server; show it instead of the stale field.
  useEffect(() => setMinutes(toMinutes(lesson.durationSeconds)), [lesson.durationSeconds]);
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState(false);

  const durationValid = minutes.trim() === "" || (/^\d+(:[0-5]\d)?$/.test(minutes.trim()) && parseMinutes(minutes) <= 24 * 3600);
  const save = useMutation({
    mutationFn: () =>
      instructor.updateLesson(lesson.id, {
        title: title.trim(),
        textContent: text.trim() ? text : null,
        ...(lesson.type === "VIDEO" ? { durationSeconds: minutes.trim() ? parseMinutes(minutes) : null } : {}),
      }),
    onSuccess: async () => {
      await onSaved();
      setSaved(true);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    if (title.trim() && durationValid) save.mutate();
  }

  const isText = lesson.type === "TEXT";
  return (
    <form onSubmit={submit} className="space-y-3">
      <fieldset disabled={locked} className="space-y-3">
        <Field label="Lesson title" error={title.trim() ? undefined : "Enter a title"}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        </Field>
        {lesson.type === "VIDEO" && (
          <Field label="Duration (m:ss)" error={durationValid ? undefined : "Enter minutes and seconds, e.g. 4:30"} hint="Filled in automatically when you upload a video.">
            <Input value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="4:30" className="max-w-32" />
          </Field>
        )}
        {lesson.type !== "QUIZ" && (
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">{isText ? "Lesson content (Markdown)" : "Notes below the video (Markdown, optional)"}</span>
              <button type="button" className="text-sm text-indigo-700 hover:underline" onClick={() => setPreview((p) => !p)}>
                {preview ? "Edit" : "Preview"}
              </button>
            </div>
            {preview ? (
              <TextLesson content={text} />
            ) : (
              <Textarea aria-label={isText ? "Lesson content" : "Video notes"} rows={isText ? 12 : 4} value={text} onChange={(e) => setText(e.target.value)} className="font-mono" maxLength={50_000} />
            )}
          </div>
        )}
        {!locked && (
          <div className="flex items-center gap-3">
            <Button type="submit" busy={save.isPending} disabled={!title.trim() || !durationValid}>
              Save lesson
            </Button>
            {saved && !save.isPending && <span className="text-sm text-emerald-700">Saved</span>}
          </div>
        )}
      </fieldset>
      {save.isError && <Alert tone="error">{errorMessage(save.error)}</Alert>}
    </form>
  );
}
