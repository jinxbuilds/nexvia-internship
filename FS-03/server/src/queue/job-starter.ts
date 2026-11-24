import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/**
 * Starts an execution of the Manual-trigger Container Apps Job that runs the transcode worker.
 *
 * The worker (`--exit-when-idle`) drains the whole queue and exits, so one execution per burst of
 * uploads is enough: starts are spaced at least `minIntervalMs` apart per API replica. A start
 * inside that window is skipped because the execution started just before is still booting or
 * running and will pick the new job up. If a start fails, the job stays in Redis and the
 * reconciliation (API start-up and hourly) starts an execution while jobs are waiting.
 *
 * Authentication uses the Container App's system-assigned managed identity, whose only role is
 * `Microsoft.App/jobs/start/action` on this one job.
 */
export interface JobStarter {
  /** Never throws. Returns whether an execution was started. */
  start(reason: string): Promise<boolean>;
}

export interface JobStarterOptions {
  resourceId: string;
  identityEndpoint: string;
  identityHeader: string;
  fetch?: typeof fetch;
  now?: () => number;
  minIntervalMs?: number;
}

const ARM = "https://management.azure.com";
const JOBS_API_VERSION = "2024-03-01";
const TOKEN_API_VERSION = "2019-08-01";

export function createJobStarter(options: JobStarterOptions): JobStarter {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const minIntervalMs = options.minIntervalMs ?? 30_000;
  let lastStart = -Infinity;
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken() {
    if (token && now() < token.expiresAt - 5 * 60_000) return token.value;
    const url = new URL(options.identityEndpoint);
    url.searchParams.set("resource", `${ARM}/`);
    url.searchParams.set("api-version", TOKEN_API_VERSION);
    const res = await doFetch(url, { headers: { "X-IDENTITY-HEADER": options.identityHeader } });
    if (!res.ok) throw new Error(`managed identity token request failed with ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_on: string | number };
    token = { value: body.access_token, expiresAt: Number(body.expires_on) * 1000 };
    return token.value;
  }

  return {
    async start(reason) {
      if (now() - lastStart < minIntervalMs) return false;
      lastStart = now();
      try {
        const res = await doFetch(`${ARM}${options.resourceId}/start?api-version=${JOBS_API_VERSION}`, {
          method: "POST",
          headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
          body: "{}",
        });
        if (!res.ok) throw new Error(`job start returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
        const execution = (await res.json().catch(() => null)) as { name?: string } | null;
        logger.info({ reason, execution: execution?.name }, "transcode job execution started");
        return true;
      } catch (err) {
        // Allow the next caller (or reconciliation) to try again straight away.
        lastStart = -Infinity;
        logger.error({ err, reason }, "could not start the transcode job; reconciliation will retry");
        return false;
      }
    },
  };
}

const disabled: JobStarter = { start: async () => false };
let current: JobStarter | undefined;

/** The starter for this process: a no-op unless TRANSCODE_JOB_RESOURCE_ID and a managed identity are configured. */
export function transcodeJobStarter(): JobStarter {
  if (current) return current;
  const { TRANSCODE_JOB_RESOURCE_ID: resourceId, IDENTITY_ENDPOINT: identityEndpoint, IDENTITY_HEADER: identityHeader } = env;
  if (!resourceId) return (current = disabled);
  if (!identityEndpoint || !identityHeader) {
    logger.error("TRANSCODE_JOB_RESOURCE_ID is set but the app has no managed identity; transcode jobs will not be started");
    return (current = disabled);
  }
  return (current = createJobStarter({ resourceId, identityEndpoint, identityHeader }));
}

/** Tests replace the starter to observe calls; pass undefined to go back to the configured one. */
export function setTranscodeJobStarter(starter: JobStarter | undefined) {
  current = starter;
}
