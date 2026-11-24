import { afterAll, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { closeTranscodeQueue, transcodeQueue } from "../src/queue/transcode-queue.js";

const TABLES = [
  "QuizAttempt",
  "Option",
  "Question",
  "Quiz",
  "LessonProgress",
  "VideoAsset",
  "Enrollment",
  "Lesson",
  "Section",
  "Course",
  "User",
];

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} CASCADE`);
  await transcodeQueue().obliterate({ force: true });
});

afterAll(async () => {
  await closeTranscodeQueue();
  await prisma.$disconnect();
});
