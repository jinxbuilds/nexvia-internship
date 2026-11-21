import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { isApiError } from "../../api/client";
import { auth } from "../../api/endpoints";
import { homeFor, useAuth } from "../../auth/context";
import { Alert, Button, Card, Field, Input, cx, errorMessage } from "../../components/ui";
import { safeNext } from "../../auth/safeNext";

const schema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z.email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  role: z.enum(["STUDENT", "INSTRUCTOR"]),
});
type Values = z.infer<typeof schema>;

const roles = [
  { value: "STUDENT", title: "Learn", text: "Enroll in courses and track your progress." },
  { value: "INSTRUCTOR", title: "Teach", text: "Create courses and submit them for review." },
] as const;

export function RegisterPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { role: "STUDENT" } });
  const role = watch("role");

  const onSubmit = handleSubmit(async (values) => {
    try {
      const user = await auth.register(values);
      setUser(user);
      navigate(safeNext(params.get("next")) ?? homeFor(user), { replace: true });
    } catch (err) {
      if (isApiError(err, "EMAIL_TAKEN")) {
        setError("email", { message: "An account with this email already exists" });
      } else {
        setError("root", { message: errorMessage(err) });
      }
    }
  });

  return (
    <div className="mx-auto max-w-md">
      <Card className="p-6">
        <h1 className="mb-4 text-xl font-semibold">Create an account</h1>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {errors.root && <Alert tone="error">{errors.root.message}</Alert>}
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700">I want to</legend>
            <div className="grid grid-cols-2 gap-3">
              {roles.map((r) => (
                <label
                  key={r.value}
                  className={cx(
                    "cursor-pointer rounded-md border p-3 text-sm",
                    role === r.value ? "border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500" : "border-slate-300 bg-white",
                  )}
                >
                  <input type="radio" value={r.value} className="sr-only" {...register("role")} />
                  <span className="block font-medium">{r.title}</span>
                  <span className="text-slate-600">{r.text}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Name" error={errors.name?.message}>
            <Input autoComplete="name" {...register("name")} />
          </Field>
          <Field label="Email" error={errors.email?.message}>
            <Input type="email" autoComplete="email" {...register("email")} />
          </Field>
          <Field label="Password" error={errors.password?.message} hint="At least 8 characters">
            <Input type="password" autoComplete="new-password" {...register("password")} />
          </Field>
          <Button type="submit" busy={isSubmitting} className="w-full">
            Create account
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-600">
          Already registered?{" "}
          <Link to="/login" className="font-medium text-indigo-700 hover:underline">
            Log in
          </Link>
        </p>
      </Card>
    </div>
  );
}
