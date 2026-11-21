import { afterAll, beforeEach } from "vitest";
import { prisma } from "../src/lib/prisma.js";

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
});

afterAll(async () => {
  await prisma.$disconnect();
});
