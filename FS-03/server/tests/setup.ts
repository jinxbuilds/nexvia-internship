import { afterAll, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { certificateQueue, closeCertificateQueue } from "../src/queue/certificate-queue.js";
import { closeTranscodeQueue, transcodeQueue } from "../src/queue/transcode-queue.js";

const TABLES = [
  "LiveSession",
  "Certificate",
  "ProcessedPaymentEvent",
  "Payout",
  "AuditLog",
  "Payment",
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
  await certificateQueue().obliterate({ force: true });
});

afterAll(async () => {
  await closeCertificateQueue();
  await closeTranscodeQueue();
  await prisma.$disconnect();
});
