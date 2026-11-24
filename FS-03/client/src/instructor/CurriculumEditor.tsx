import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { instructor } from "../api/endpoints";
import type { CourseTree, LessonType, TreeLesson, TreeSection } from "../api/types";
import { LessonIcon } from "../components/LessonIcon";
import { Alert, Badge, Button, EmptyState, Input, Select, cx, errorMessage } from "../components/ui";
import { lessonTypeLabel } from "../lib/format";
import { courseKey } from "./CourseBuilderPage";
import { LessonEditor } from "./LessonEditor";

/**
 * Sections and lessons with drag-to-reorder (mouse, touch or keyboard via the
 * handle). Reorders are applied to the cache straight away and rolled back if
 * the server refuses them.
 */
export function CurriculumEditor({ course, locked }: { course: CourseTree; locked: boolean }) {
  const queryClient = useQueryClient();
  const key = courseKey(course.id);
  const [error, setError] = useState<string | null>(null);
  const [openLessonId, setOpenLessonId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  async function optimisticReorder(apply: (tree: CourseTree) => CourseTree, request: () => Promise<unknown>) {
    setError(null);
    await queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<CourseTree>(key);
    if (previous) queryClient.setQueryData<CourseTree>(key, apply(previous));
    try {
      await request();
    } catch (err) {
      if (previous) queryClient.setQueryData(key, previous);
      setError(`Reordering failed: ${errorMessage(err)}`);
    } finally {
      void refresh();
    }
  }

  function onSectionDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = course.sections.map((s) => s.id);
    const nextIds = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    void optimisticReorder(
      (tree) => ({ ...tree, sections: nextIds.map((id) => tree.sections.find((s) => s.id === id)!) }),
      () => instructor.reorderSections(course.id, nextIds),
    );
  }

  function onLessonDragEnd(section: TreeSection, { active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = section.lessons.map((l) => l.id);
    const nextIds = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    void optimisticReorder(
      (tree) => ({
        ...tree,
        sections: tree.sections.map((s) => (s.id === section.id ? { ...s, lessons: nextIds.map((id) => s.lessons.find((l) => l.id === id)!) } : s)),
      }),
      () => instructor.reorderLessons(section.id, nextIds),
    );
  }

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      {course.sections.length === 0 && <EmptyState title="No sections yet">Add a section, then add video, reading or quiz lessons to it.</EmptyState>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onSectionDragEnd}>
        <SortableContext items={course.sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <ol className="space-y-4">
            {course.sections.map((section, index) => (
              <SortableItem key={section.id} id={section.id} disabled={locked} label={`section ${section.title}`}>
                {(handle) => (
                  <SectionCard
                    section={section}
                    index={index}
                    locked={locked}
                    handle={handle}
                    onChanged={refresh}
                    lessonList={
                      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => onLessonDragEnd(section, e)}>
                        <SortableContext items={section.lessons.map((l) => l.id)} strategy={verticalListSortingStrategy}>
                          <ul className="divide-y divide-slate-100">
                            {section.lessons.map((lesson) => (
                              <SortableItem key={lesson.id} id={lesson.id} disabled={locked} label={`lesson ${lesson.title}`}>
                                {(lessonHandle) => (
                                  <LessonRow
                                    lesson={lesson}
                                    handle={lessonHandle}
                                    open={openLessonId === lesson.id}
                                    onToggle={() => setOpenLessonId(openLessonId === lesson.id ? null : lesson.id)}
                                    locked={locked}
                                    courseId={course.id}
                                  />
                                )}
                              </SortableItem>
                            ))}
                          </ul>
                        </SortableContext>
                      </DndContext>
                    }
                  />
                )}
              </SortableItem>
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      {!locked && <AddSectionForm courseId={course.id} onAdded={refresh} />}
    </div>
  );
}

function SortableItem({ id, disabled, label, children }: { id: string; disabled: boolean; label: string; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const handle = disabled ? null : (
    <button
      type="button"
      ref={setActivatorNodeRef}
      className="cursor-grab touch-none rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 active:cursor-grabbing"
      aria-label={`Drag to reorder ${label}`}
      {...attributes}
      {...listeners}
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden="true">
        <path d="M7 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm0 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm-1.5 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM16 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0zm-1.5 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM16 16a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z" />
      </svg>
    </button>
  );
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cx(isDragging && "relative z-10 opacity-80 shadow-lg")}>
      {children(handle)}
    </li>
  );
}

function SectionCard({
  section,
  index,
  locked,
  handle,
  onChanged,
  lessonList,
}: {
  section: TreeSection;
  index: number;
  locked: boolean;
  handle: ReactNode;
  onChanged: () => Promise<unknown>;
  lessonList: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(section.title);
  const rename = useMutation({
    mutationFn: () => instructor.renameSection(section.id, title.trim()),
    onSuccess: async () => {
      await onChanged();
      setEditing(false);
    },
  });
  const remove = useMutation({ mutationFn: () => instructor.deleteSection(section.id), onSuccess: onChanged });

  return (
    <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-3 py-2">
        {handle}
        {editing ? (
          <form
            className="flex flex-1 flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim()) rename.mutate();
            }}
          >
            <Input aria-label="Section title" value={title} onChange={(e) => setTitle(e.target.value)} className="min-w-48 flex-1" autoFocus maxLength={120} />
            <Button type="submit" busy={rename.isPending} disabled={!title.trim()}>
              Save
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setTitle(section.title);
              }}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <>
            <h3 className="flex-1 font-medium">
              <span className="text-slate-500">Section {index + 1}:</span> {section.title}
            </h3>
            {!locked && (
              <>
                <Button variant="ghost" onClick={() => setEditing(true)}>
                  Rename
                </Button>
                <Button
                  variant="ghost"
                  busy={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Delete section "${section.title}" and its ${section.lessons.length} lesson(s)?`)) remove.mutate();
                  }}
                >
                  Delete
                </Button>
              </>
            )}
          </>
        )}
      </div>
      {(rename.isError || remove.isError) && (
        <div className="px-3 pt-2">
          <Alert tone="error">{errorMessage(rename.error ?? remove.error)}</Alert>
        </div>
      )}
      {section.lessons.length === 0 ? <p className="px-4 py-3 text-sm text-slate-500">No lessons in this section yet.</p> : lessonList}
      {!locked && <AddLessonForm sectionId={section.id} onAdded={onChanged} />}
    </div>
  );
}

function lessonStatus(lesson: TreeLesson): { text: string; tone: string } | null {
  if (lesson.type === "VIDEO") {
    switch (lesson.video?.status) {
      case "READY":
        return { text: "Video ready", tone: "bg-emerald-100 text-emerald-800" };
      case "UPLOADED":
      case "PROCESSING":
        return { text: "Processing…", tone: "bg-sky-100 text-sky-800" };
      case "FAILED":
        return { text: "Processing failed", tone: "bg-red-100 text-red-800" };
      default:
        return { text: "No video", tone: "bg-amber-100 text-amber-800" };
    }
  }
  if (lesson.type === "QUIZ") {
    const n = lesson.quiz?._count.questions ?? 0;
    return n ? { text: `${n} question${n === 1 ? "" : "s"}`, tone: "bg-emerald-100 text-emerald-800" } : { text: "No questions", tone: "bg-amber-100 text-amber-800" };
  }
  return lesson.textContent?.trim() ? null : { text: "Empty", tone: "bg-amber-100 text-amber-800" };
}

function LessonRow({
  lesson,
  handle,
  open,
  onToggle,
  locked,
  courseId,
}: {
  lesson: TreeLesson;
  handle: ReactNode;
  open: boolean;
  onToggle: () => void;
  locked: boolean;
  courseId: string;
}) {
  const status = lessonStatus(lesson);
  return (
    <div className="bg-white">
      <div className="flex items-center gap-2 px-3 py-2">
        {handle}
        <LessonIcon type={lesson.type} />
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex-1 text-left text-sm hover:text-indigo-700">
          {lesson.title}
        </button>
        {status && <Badge className={status.tone}>{status.text}</Badge>}
        <Button variant="ghost" onClick={onToggle} aria-label={open ? `Close ${lesson.title}` : `Edit ${lesson.title}`}>
          {open ? "Close" : locked ? "View" : "Edit"}
        </Button>
      </div>
      {open && (
        <div className="border-t border-slate-100 bg-slate-50 px-4 py-4">
          <LessonEditor lesson={lesson} courseId={courseId} locked={locked} />
        </div>
      )}
    </div>
  );
}

function AddSectionForm({ courseId, onAdded }: { courseId: string; onAdded: () => Promise<unknown> }) {
  const [title, setTitle] = useState("");
  const add = useMutation({
    mutationFn: () => instructor.addSection(courseId, title.trim()),
    onSuccess: async () => {
      setTitle("");
      await onAdded();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim()) add.mutate();
  }
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-white p-3">
      <div className="flex flex-wrap gap-2">
        <Input aria-label="New section title" placeholder="New section title" value={title} onChange={(e) => setTitle(e.target.value)} className="min-w-48 flex-1" maxLength={120} />
        <Button type="submit" busy={add.isPending} disabled={!title.trim()}>
          Add section
        </Button>
      </div>
      {add.isError && <Alert tone="error">{errorMessage(add.error)}</Alert>}
    </form>
  );
}

function AddLessonForm({ sectionId, onAdded }: { sectionId: string; onAdded: () => Promise<unknown> }) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState<LessonType>("VIDEO");
  const add = useMutation({
    mutationFn: () => instructor.addLesson(sectionId, { title: title.trim(), type }),
    onSuccess: async () => {
      setTitle("");
      await onAdded();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim()) add.mutate();
  }
  return (
    <form onSubmit={submit} className="space-y-2 border-t border-slate-100 px-3 py-3">
      <div className="flex flex-wrap gap-2">
        <Input aria-label="New lesson title" placeholder="New lesson title" value={title} onChange={(e) => setTitle(e.target.value)} className="min-w-48 flex-1" maxLength={120} />
        <div className="w-32 shrink-0">
          <Select aria-label="New lesson type" value={type} onChange={(e) => setType(e.target.value as LessonType)}>
            {(["VIDEO", "TEXT", "QUIZ"] as const).map((t) => (
              <option key={t} value={t}>
                {lessonTypeLabel[t]}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary" busy={add.isPending} disabled={!title.trim()}>
          Add lesson
        </Button>
      </div>
      {add.isError && <Alert tone="error">{errorMessage(add.error)}</Alert>}
    </form>
  );
}
