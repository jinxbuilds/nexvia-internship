import { Queue, Worker } from "bullmq";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { queueRedis, workerConnection } from "./transcode-queue.js";

export const CERTIFICATE_QUEUE = "certificates";
/** Attempts per job (first try + 2 retries), with exponential backoff starting at 10 s. */
export const CERTIFICATE_ATTEMPTS = 3;
export const CERTIFICATE_BACKOFF_MS = 10_000;

export interface CertificateJobData {
  certificateId: string;
}

let queue: Queue<CertificateJobData> | null = null;

/** The API's handle on the queue, on the same Redis connection as the transcode queue. */
export function certificateQueue(): Queue<CertificateJobData> {
  if (!queue) {
    queue = new Queue<CertificateJobData>(CERTIFICATE_QUEUE, { connection: queueRedis(), prefix: env.QUEUE_PREFIX });
    queue.on("error", (err) => logger.warn({ err: err.message }, "certificate queue error"));
  }
  return queue;
}

/**
 * Queues the PDF for a certificate. The job id is the certificate id, so queuing it twice while
 * the job exists is a no-op; finished jobs are removed, which lets reconciliation queue it again.
 */
export function enqueueCertificate(certificateId: string) {
  return certificateQueue().add(
    "generate",
    { certificateId },
    {
      jobId: certificateId,
      attempts: CERTIFICATE_ATTEMPTS,
      backoff: { type: "exponential", delay: CERTIFICATE_BACKOFF_MS },
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}

let worker: { worker: Worker<CertificateJobData>; connection: ReturnType<typeof workerConnection> } | null = null;

/**
 * Starts the certificate worker inside this process (the API). PDF generation takes milliseconds,
 * so it needs no separate worker deployment like transcoding does.
 */
export function startCertificateWorker(handler: (certificateId: string) => Promise<unknown>) {
  if (worker) return worker.worker;
  const connection = workerConnection();
  const w = new Worker<CertificateJobData>(
    CERTIFICATE_QUEUE,
    async (job) => {
      await handler(job.data.certificateId);
    },
    { connection, prefix: env.QUEUE_PREFIX, concurrency: 2 },
  );
  w.on("error", (err) => logger.error({ err }, "certificate worker error"));
  w.on("failed", (job, err) =>
    logger.warn({ certificateId: job?.data.certificateId, attempt: job?.attemptsMade, err: err.message }, "certificate job failed"),
  );
  worker = { worker: w, connection };
  return w;
}

export async function closeCertificateQueue(): Promise<void> {
  if (worker) {
    const { worker: w, connection } = worker;
    worker = null;
    await w.close();
    connection.disconnect();
  }
  if (queue) {
    const q = queue;
    queue = null;
    await q.close();
  }
}
