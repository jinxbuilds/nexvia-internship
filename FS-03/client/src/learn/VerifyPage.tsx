import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { certificates } from "../api/endpoints";
import { isApiError } from "../api/client";
import { Alert, Button, Card, ErrorState, Input, PageHeader, PageSpinner } from "../components/ui";
import { formatDate } from "../lib/format";

/** Public page: /verify/:code confirms that a certificate exists and shows what it says. */
export function VerifyPage() {
  const { code } = useParams();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Verify a certificate" />
      {code ? <Result code={code} /> : <CodeForm />}
      {code && (
        <p className="mt-4 text-sm">
          <Link to="/verify" className="text-indigo-700 hover:underline">
            Check another code
          </Link>
        </p>
      )}
    </div>
  );
}

function CodeForm() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const code = value.trim();
    if (code) navigate(`/verify/${encodeURIComponent(code)}`);
  };
  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <label htmlFor="code" className="block text-sm font-medium">
          Verification code
        </label>
        <Input id="code" value={value} onChange={(e) => setValue(e.target.value)} placeholder="FS3-XXXX-XXXX-XXXX" autoComplete="off" />
        <Button type="submit">Verify</Button>
      </form>
    </Card>
  );
}

function Result({ code }: { code: string }) {
  const result = useQuery({ queryKey: ["verify", code], queryFn: () => certificates.verify(code), retry: false });
  if (result.isPending) return <PageSpinner />;
  if (result.isError) {
    if (isApiError(result.error, "NOT_FOUND")) {
      return <Alert tone="error">No certificate matches the code {code}. Check it for typing mistakes.</Alert>;
    }
    return <ErrorState error={result.error} onRetry={() => result.refetch()} />;
  }
  const c = result.data;
  return (
    <Card className="space-y-3">
      <Alert tone="success">This certificate is authentic.</Alert>
      <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-slate-600">Awarded to</dt>
        <dd className="font-medium">{c.studentName}</dd>
        <dt className="text-slate-600">Course</dt>
        <dd className="font-medium">{c.courseTitle}</dd>
        <dt className="text-slate-600">Instructor</dt>
        <dd>{c.instructorName}</dd>
        <dt className="text-slate-600">Issued on</dt>
        <dd>{formatDate(c.issuedAt)}</dd>
        <dt className="text-slate-600">Code</dt>
        <dd className="font-mono">{c.code}</dd>
      </dl>
    </Card>
  );
}
