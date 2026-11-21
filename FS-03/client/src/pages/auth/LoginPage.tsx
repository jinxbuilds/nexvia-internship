import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { auth } from "../../api/endpoints";
import { homeFor, useAuth } from "../../auth/context";
import { Alert, Button, Card, Field, Input, errorMessage } from "../../components/ui";
import { safeNext } from "../../auth/safeNext";

const schema = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
type Values = z.infer<typeof schema>;

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const user = await auth.login(values);
      setUser(user);
      navigate(safeNext(params.get("next")) ?? homeFor(user), { replace: true });
    } catch (err) {
      setError("root", { message: errorMessage(err) });
    }
  });

  return (
    <div className="mx-auto max-w-md">
      <Card className="p-6">
        <h1 className="mb-4 text-xl font-semibold">Log in</h1>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {errors.root && <Alert tone="error">{errors.root.message}</Alert>}
          <Field label="Email" error={errors.email?.message}>
            <Input type="email" autoComplete="email" {...register("email")} />
          </Field>
          <Field label="Password" error={errors.password?.message}>
            <Input type="password" autoComplete="current-password" {...register("password")} />
          </Field>
          <Button type="submit" busy={isSubmitting} className="w-full">
            Log in
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-600">
          No account yet?{" "}
          <Link to={`/register${params.get("next") ? `?next=${encodeURIComponent(params.get("next")!)}` : ""}`} className="font-medium text-indigo-700 hover:underline">
            Sign up
          </Link>
        </p>
      </Card>
    </div>
  );
}
