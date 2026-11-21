import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Banner, Button, Field, inputClass } from "../../components/ui";
import { AuthLayout } from "./AuthLayout";

const schema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100),
    email: z.string().trim().min(1, "Email is required").pipe(z.email("Enter a valid email")),
    password: z.string().min(8, "At least 8 characters").max(128),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "Passwords do not match", path: ["confirm"] });
type FormValues = z.infer<typeof schema>;

export function RegisterPage() {
  const { register: registerUser } = useAuth();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async ({ name, email, password }) => {
    setServerError(null);
    try {
      await registerUser({ name, email, password });
      navigate("/workspaces", { replace: true });
    } catch (error) {
      setServerError(errorMessage(error));
    }
  });

  return (
    <AuthLayout
      title="Create your account"
      footer={
        <>
          Already registered?{" "}
          <Link to="/login" className="font-medium text-indigo-600 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {serverError && <Banner>{serverError}</Banner>}
        <Field label="Name" error={errors.name?.message}>
          {(id) => <input id={id} autoComplete="name" className={inputClass} {...register("name")} />}
        </Field>
        <Field label="Email" error={errors.email?.message}>
          {(id) => <input id={id} type="email" autoComplete="email" className={inputClass} {...register("email")} />}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {(id) => <input id={id} type="password" autoComplete="new-password" className={inputClass} {...register("password")} />}
        </Field>
        <Field label="Confirm password" error={errors.confirm?.message}>
          {(id) => <input id={id} type="password" autoComplete="new-password" className={inputClass} {...register("confirm")} />}
        </Field>
        <Button type="submit" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? "Creating account…" : "Create account"}
        </Button>
      </form>
    </AuthLayout>
  );
}
