import { afterAll, beforeAll, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { closeQueues } from "../src/queue/queues.js";
import { clearQueues, waitForQueuesIdle } from "./queue-helpers.js";

const TABLES = [
  "SprintReport",
  "WorkspaceSummary",
  "WebhookDelivery",
  "Webhook",
  "Notification",
  "DomainEvent",
  "AuditLog",
  "Comment",
  "Attachment",
  "Issue",
  "Sprint",
  "Board",
  "WorkflowTransition",
  "WorkflowStatus",
  "Workflow",
  "Project",
  "Membership",
  "Workspace",
  "User",
];

// The BullMQ workers run in-process against the docker compose Redis (prefix fs04-test),
// so events created by the API are processed exactly as in production. The workers are
// imported inside the hook so that a test file's vi.mock (e.g. the S3 storage fake)
// applies to the modules they load.
beforeAll(async () => {
  await clearQueues();
  const { startWorkers } = await import("../src/queue/workers.js");
  startWorkers();
});

beforeEach(async () => {
  // Let jobs from the previous test finish before their rows disappear.
  await waitForQueuesIdle();
  await clearQueues();
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} CASCADE`);
});

afterAll(async () => {
  await waitForQueuesIdle();
  const { stopWorkers } = await import("../src/queue/workers.js");
  await stopWorkers();
  await closeQueues();
  await prisma.$disconnect();
});
