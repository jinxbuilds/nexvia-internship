import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { CourseFields } from "../api/types";
import { Alert, Button, Field, Input, Select, Textarea } from "../components/ui";
import { levelLabel } from "../lib/format";

const schema = z.object({
  title: z.string().trim().min(3, "At least 3 characters").max(120),
  subtitle: z.string().trim().max(160),
  description: z.string().trim().min(1, "Describe the course").max(5000),
  category: z.string().trim().min(1, "Enter a category").max(50),
  level: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]),
  price: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, "Enter a price like 0 or 19.99")
    .refine((v) => Number(v) <= 10_000, "At most 10,000"),
});
type Values = z.infer<typeof schema>;

export function toFields(values: Values): CourseFields {
  return {
    title: values.title,
    subtitle: values.subtitle || null,
    description: values.description,
    category: values.category,
    level: values.level,
    priceCents: Math.round(Number(values.price) * 100),
  };
}

export function CourseForm({
  initial,
  submitLabel,
  onSubmit,
  disabled = false,
  error,
}: {
  initial?: CourseFields;
  submitLabel: string;
  /** Resolves true when saved; reports its own errors through `error`. */
  onSubmit: (fields: CourseFields) => Promise<boolean>;
  disabled?: boolean;
  error?: string | null;
}) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: initial?.title ?? "",
      subtitle: initial?.subtitle ?? "",
      description: initial?.description ?? "",
      category: initial?.category ?? "",
      level: initial?.level ?? "BEGINNER",
      price: initial ? (initial.priceCents / 100).toFixed(2).replace(/\.00$/, "") : "0",
    },
  });

  const submit = handleSubmit(async (values) => {
    // Keep the form dirty when saving failed so the user can retry.
    if (await onSubmit(toFields(values))) reset(values);
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset disabled={disabled} className="space-y-4">
        <Field label="Title" error={errors.title?.message}>
          <Input {...register("title")} />
        </Field>
        <Field label="Subtitle" error={errors.subtitle?.message} hint="Optional, shown on the course card">
          <Input {...register("subtitle")} />
        </Field>
        <Field label="Description" error={errors.description?.message}>
          <Textarea rows={5} {...register("description")} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Category" error={errors.category?.message}>
            <Input placeholder="e.g. Programming" {...register("category")} />
          </Field>
          <Field label="Level" error={errors.level?.message}>
            <Select {...register("level")}>
              {Object.entries(levelLabel).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Price (USD)" error={errors.price?.message} hint="0 = free. Paid enrollment arrives in a later release.">
            <Input inputMode="decimal" {...register("price")} />
          </Field>
        </div>
        <Button type="submit" busy={isSubmitting} disabled={Boolean(initial) && !isDirty}>
          {submitLabel}
        </Button>
      </fieldset>
    </form>
  );
}
