import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { admin } from "../api/endpoints";
import type { AdminCourseRow } from "../api/types";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, PageSpinner, StatusBadge, Textarea, errorMessage } from "../components/ui";
import { formatPrice } from "../lib/format";

export function AdminCoursesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const courses = useQuery({ queryKey: ["admin", "courses", search], queryFn: () => admin.courses(search) });

  const remove = useMutation({
    mutationFn: (id: string) => admin.deleteCourse(id),
    onSuccess: ({ result }) => {
      setNotice(result === "deleted" ? "Course deleted." : "Course archived: hidden from the catalog; enrolled students keep access.");
      void queryClient.invalidateQueries({ queryKey: ["admin", "courses"] });
    },
  });

  function confirmRemove(c: AdminCourseRow) {
    const message = c.deletable
      ? `Delete "${c.title}"? It has no enrollments or payments. This cannot be undone.`
      : `"${c.title}" has ${c.enrollmentCount} enrollment(s) and ${c.paymentCount} payment(s), so it cannot be deleted. Archive it instead? It leaves the catalog and cannot be bought; enrolled students keep access.`;
    if (window.confirm(message)) remove.mutate(c.id);
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Courses" />
      <div className="max-w-md">
        <Field label="Search by title">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search courses" />
        </Field>
      </div>
      {notice && <Alert tone="success">{notice}</Alert>}
      {remove.isError && <Alert tone="error">{errorMessage(remove.error)}</Alert>}

      {courses.isPending ? (
        <PageSpinner />
      ) : courses.isError ? (
        <ErrorState error={courses.error} onRetry={() => courses.refetch()} />
      ) : courses.data.length === 0 ? (
        <EmptyState title="No courses found">Try a different title.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {courses.data.map((c) => (
            <li key={c.id}>
              <Card>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold">{c.title}</h2>
                    <p className="text-sm text-slate-600">
                      {c.instructor.name} · {c.category} · {formatPrice(c.priceCents, c.currency)} · {c.enrollmentCount} enrolled · {c.paymentCount} payment
                      {c.paymentCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  <StatusBadge status={c.status} />
                  {c.archivedAt && <Badge className="bg-slate-200 text-slate-700">Archived</Badge>}
                  <Button variant="secondary" onClick={() => setEditing(editing === c.id ? null : c.id)}>
                    {editing === c.id ? "Close" : "Edit"}
                  </Button>
                  <Button variant="danger" busy={remove.isPending && remove.variables === c.id} disabled={Boolean(c.archivedAt) && !c.deletable} onClick={() => confirmRemove(c)}>
                    {c.deletable ? "Delete" : "Archive"}
                  </Button>
                </div>
                {editing === c.id && <EditForm course={c} onSaved={() => setEditing(null)} />}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EditForm({ course, onSaved }: { course: AdminCourseRow; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(course.title);
  const [description, setDescription] = useState(course.description);
  const [category, setCategory] = useState(course.category);
  const [price, setPrice] = useState((course.priceCents / 100).toString());

  const save = useMutation({
    mutationFn: () => admin.editCourse(course.id, { title, description, category, priceCents: Math.round(Number(price) * 100) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "courses"] });
      onSaved();
    },
  });
  const priceChanged = Math.round(Number(price) * 100) !== course.priceCents;

  return (
    <form
      className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Title">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={120} />
      </Field>
      <Field label="Category">
        <Input value={category} onChange={(e) => setCategory(e.target.value)} required maxLength={50} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Description">
          <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} required maxLength={5000} />
        </Field>
      </div>
      <Field label="Price (INR, 0 = free)" hint={priceChanged ? "Applies to future purchases only; past payments are unchanged." : undefined}>
        <Input type="number" min={0} max={10000} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} required />
      </Field>
      <div className="flex items-end gap-2">
        <Button type="submit" busy={save.isPending}>
          Save changes
        </Button>
      </div>
      {save.isError && (
        <div className="sm:col-span-2">
          <Alert tone="error">{errorMessage(save.error)}</Alert>
        </div>
      )}
    </form>
  );
}
