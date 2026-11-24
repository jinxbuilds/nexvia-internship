import { Worker } from "bullmq";
import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { reconcileTranscodes } from "../src/modules/videos/transcode.service.js";
import { createJobStarter, setTranscodeJobStarter, transcodeJobStarter, type JobStarter } from "../src/queue/job-starter.js";
import { TRANSCODE_QUEUE, transcodeQueue, workerConnection } from "../src/queue/transcode-queue.js";
import { addLesson, addSection, createCourse, registerUser, uploadVideo } from "./helpers.js";

const RESOURCE_ID = "/subscriptions/sub-1/resourceGroups/rg-test/providers/Microsoft.App/jobs/job-test";
const IDENTITY_ENDPOINT = "http://localhost:42356/msi/token";

/** A fake fetch for the managed identity endpoint and the ARM job start call. */
function fakeAzure(options: { startStatus?: number } = {}) {
  const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", headers: Object.fromEntries(Object.entries(init?.headers ?? {})) });
    if (url.startsWith(IDENTITY_ENDPOINT)) {
      return Response.json({ access_token: "token-1", expires_on: String(Math.floor(Date.now() / 1000) + 3600) });
    }
    const status = options.startStatus ?? 202;
    return status < 300 ? Response.json({ name: "job-test-abc123" }, { status }) : new Response("forbidden", { status });
  });
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function starterWith(azure: ReturnType<typeof fakeAzure>, clock = { t: 1_000_000 }) {
  return createJobStarter({
    resourceId: RESOURCE_ID,
    identityEndpoint: IDENTITY_ENDPOINT,
    identityHeader: "identity-header-value",
    fetch: azure.fetchImpl,
    now: () => clock.t,
    minIntervalMs: 30_000,
  });
}

describe("job starter (Manual-trigger Container Apps Job)", () => {
  it("gets a managed identity token and starts an execution of exactly the configured job", async () => {
    const azure = fakeAzure();
    expect(await starterWith(azure).start("upload")).toBe(true);

    const [tokenCall, startCall] = azure.calls as [(typeof azure.calls)[number], (typeof azure.calls)[number]];
    const tokenUrl = new URL(tokenCall.url);
    expect(tokenUrl.searchParams.get("resource")).toBe("https://management.azure.com/");
    expect(tokenCall.headers["X-IDENTITY-HEADER"]).toBe("identity-header-value");
    expect(startCall).toMatchObject({
      method: "POST",
      url: `https://management.azure.com${RESOURCE_ID}/start?api-version=2024-03-01`,
      headers: { authorization: "Bearer token-1" },
    });
  });

  it("spaces starts out and reuses the token", async () => {
    const azure = fakeAzure();
    const clock = { t: 1_000_000 };
    const starter = starterWith(azure, clock);
    expect(await starter.start("upload")).toBe(true);
    clock.t += 10_000;
    expect(await starter.start("upload")).toBe(false); // the execution just started picks this job up
    clock.t += 25_000;
    expect(await starter.start("upload")).toBe(true);
    expect(azure.calls.filter((c) => c.url.startsWith(IDENTITY_ENDPOINT))).toHaveLength(1);
    expect(azure.calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });

  it("does not throw when Azure refuses, and lets the next call try again at once", async () => {
    const azure = fakeAzure({ startStatus: 403 });
    const starter = starterWith(azure);
    expect(await starter.start("upload")).toBe(false);
    expect(await starter.start("reconcile")).toBe(false);
    expect(azure.calls.filter((c) => c.method === "POST")).toHaveLength(2);
  });

  it("is a no-op when no job is configured (local development)", async () => {
    expect(await transcodeJobStarter().start("upload")).toBe(false);
  });
});

describe("starting the worker from the API", () => {
  const started: string[] = [];
  const recording: JobStarter = {
    start: async (reason) => {
      started.push(reason);
      return true;
    },
  };
  afterEach(() => {
    setTranscodeJobStarter(undefined);
    started.length = 0;
  });

  async function videoLesson() {
    const instructor = await registerUser("INSTRUCTOR");
    const course = await createCourse(instructor);
    const section = await addSection(instructor, course.id);
    return { instructor, lesson: await addLesson(instructor, section.id, "VIDEO") };
  }

  it("starts an execution right after an upload is queued", async () => {
    setTranscodeJobStarter(recording);
    const { instructor, lesson } = await videoLesson();
    await uploadVideo(instructor, lesson.id);
    await vi.waitFor(() => expect(started).toEqual(["upload"]));
  });

  it("reconciliation starts an execution only while jobs are waiting", async () => {
    const { instructor, lesson } = await videoLesson();
    const { assetId } = await uploadVideo(instructor, lesson.id);
    await transcodeQueue().obliterate({ force: true }); // as after a Redis restart

    setTranscodeJobStarter(recording);
    await reconcileTranscodes();
    expect(started).toEqual(["reconcile"]);

    started.length = 0;
    await prisma.videoAsset.update({ where: { id: assetId }, data: { status: "READY" } });
    await transcodeQueue().obliterate({ force: true });
    await reconcileTranscodes();
    expect(started).toEqual([]);
  });

  it("reconciliation starts no second execution while the job is being processed", async () => {
    const { instructor, lesson } = await videoLesson();
    const { assetId } = await uploadVideo(instructor, lesson.id);
    // A running execution: the job is active and locked, the asset PROCESSING.
    const worker = new Worker(TRANSCODE_QUEUE, null, { connection: workerConnection(), prefix: env.QUEUE_PREFIX, autorun: false });
    try {
      expect((await worker.getNextJob("test-token", { block: false }))?.id).toBe(assetId);
      await prisma.videoAsset.update({ where: { id: assetId }, data: { status: "PROCESSING", transcodeAttempts: 1, processingStartedAt: new Date() } });

      setTranscodeJobStarter(recording);
      const result = await reconcileTranscodes();
      expect(result.queued).toBe(1); // the re-add is a no-op for the active job id
      expect(await transcodeQueue().getJobCounts("wait", "active")).toEqual({ wait: 0, active: 1 });
      expect(started).toEqual([]);
    } finally {
      await worker.close(true);
    }
  });
});
