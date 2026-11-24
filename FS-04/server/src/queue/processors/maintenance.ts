import type { Job } from "bullmq";
import { logger } from "../../lib/logger.js";
import { removeStaleAttachments } from "../../modules/attachments/attachments.service.js";
import { reconcileOutbox } from "../dispatch.js";
import { reconcileDeliveries } from "./webhooks.js";

/** Unconfirmed uploads older than this are removed (upload URLs expire after minutes). */
export const STALE_UPLOAD_AGE_MS = 60 * 60 * 1000;

/**
 * The hourly housekeeping job. It is the only scheduled database work: the Neon free
 * plan bills compute while the database is awake, so nothing polls Postgres more often.
 */
export async function processMaintenance(job: Job): Promise<unknown> {
  switch (job.name) {
    case "hourly-maintenance": {
      const staleUploads = await removeStaleAttachments(STALE_UPLOAD_AGE_MS);
      const events = await reconcileOutbox();
      const deliveries = await reconcileDeliveries();
      return { staleUploads, events, deliveries };
    }
    default:
      logger.warn({ job: job.name }, "unknown maintenance job");
      return null;
  }
}
