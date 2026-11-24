import { getQueue, QUEUE_NAMES } from "../src/queue/queues.js";

const BUSY_STATES = ["waiting", "active", "delayed", "prioritized", "waiting-children"] as const;

/** Waits until no queue has work left (including retries waiting out their backoff). */
export async function waitForQueuesIdle(timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const counts = await Promise.all(QUEUE_NAMES.map((name) => getQueue(name).getJobCounts(...BUSY_STATES)));
    const busy = counts.reduce((sum, c) => sum + Object.values(c).reduce((a, b) => a + b, 0), 0);
    if (busy === 0) return;
    if (Date.now() > deadline) throw new Error(`queues still busy after ${timeoutMs} ms: ${JSON.stringify(counts)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Removes every job and scheduler under the test prefix. */
export async function clearQueues(): Promise<void> {
  for (const name of QUEUE_NAMES) await getQueue(name).obliterate({ force: true });
}
