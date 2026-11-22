import { afterAll, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma.js";

const TABLES = [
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

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} CASCADE`);
});

afterAll(async () => {
  await prisma.$disconnect();
});
