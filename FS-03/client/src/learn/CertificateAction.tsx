import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { certificates } from "../api/endpoints";
import type { CertificateInfo } from "../api/types";
import { Alert, Button, errorMessage } from "../components/ui";
import { startDownload } from "../lib/download";

/**
 * Download button for a certificate. The server hands out a short-lived link each time, so it is
 * requested on click rather than stored.
 */
export function CertificateDownload({ certificate }: { certificate: CertificateInfo }) {
  const download = useMutation({
    mutationFn: () => certificates.download(certificate.id),
    onSuccess: (link) => startDownload(link.url),
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button busy={download.isPending} disabled={!certificate.ready} onClick={() => download.mutate()}>
          Download certificate (PDF)
        </Button>
        <Link to={`/verify/${certificate.code}`} className="text-sm text-indigo-700 hover:underline">
          Verification page
        </Link>
      </div>
      {!certificate.ready && <p className="text-sm text-slate-600">Your certificate is being prepared. This takes a few seconds.</p>}
      {download.isError && <Alert tone="error">{errorMessage(download.error)}</Alert>}
    </div>
  );
}

/** Shown on the player once the student has finished every lesson. Polls while the PDF is being generated. */
export function CertificateBanner({ courseId }: { courseId: string }) {
  const certificate = useQuery({
    queryKey: ["certificate", courseId],
    queryFn: () => certificates.mine(courseId),
    // Generation takes seconds; look again until it is ready.
    refetchInterval: (query) => (query.state.data && !query.state.data.ready ? 2000 : false),
  });
  if (!certificate.data) return null;
  return (
    <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
      <p className="mb-2 font-medium text-emerald-900">You completed this course. Your certificate is ready to share.</p>
      <CertificateDownload certificate={certificate.data} />
    </div>
  );
}
