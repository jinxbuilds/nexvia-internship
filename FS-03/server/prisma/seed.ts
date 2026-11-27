/**
 * Demo data for local development: `npm run db:seed`.
 *
 * Data is created through the same service layer the API uses (course review,
 * enrollment, grading, progress), so statuses and scores are real. Re-running
 * the seed replaces the previous demo users (emails ending in @demo.test) and
 * their courses; nothing else in the database is touched.
 *
 * Videos: set SEED_VIDEO_PATH to a local .mp4/.webm file to attach it to video
 * lessons (it is uploaded through the real upload service). Without it, the
 * published seed courses contain no video lessons, because a video lesson
 * without a file cannot pass review.
 */
import { open, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { faker } from "@faker-js/faker";
import argon2 from "argon2";
import { env } from "../src/config/env.js";
import type { CourseLevel, Role } from "../src/generated/prisma/client.js";
import { prisma } from "../src/lib/prisma.js";
import { deleteStoredFiles, storage } from "../src/storage/index.js";
import { assetFileKeys } from "../src/storage/storage.js";
import { closeTranscodeQueue } from "../src/queue/transcode-queue.js";
import { removeOrphanedFiles } from "../src/storage/orphans.js";
import { detectVideoType, SIGNATURE_LENGTH, type VideoMimeType } from "../src/storage/video-signature.js";
import * as catalog from "../src/modules/catalog/catalog.service.js";
import * as courses from "../src/modules/instructor/courses.service.js";
import * as curriculum from "../src/modules/instructor/curriculum.service.js";
import * as learning from "../src/modules/learning/learning.service.js";
import * as quizzes from "../src/modules/quizzes/quizzes.service.js";
import * as review from "../src/modules/review/review.service.js";
import * as videos from "../src/modules/videos/videos.service.js";
import type { AuthUser } from "../src/types/express.js";

const DEMO_DOMAIN = "demo.test";
const STUDENT_COUNT = 8;

if (env.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
const password = process.env.SEED_USER_PASSWORD;
if (!password || password.length < 8) throw new Error("Set SEED_USER_PASSWORD (min 8 chars) in FS-03/.env");

faker.seed(2026);

type Outcome = "PUBLISHED" | "PENDING_REVIEW" | "REJECTED" | "DRAFT";

interface CoursePlan {
  instructor: 0 | 1;
  title: string;
  subtitle: string;
  category: string;
  level: CourseLevel;
  priceCents: number;
  outcome: Outcome;
  sections: string[];
}

const COURSES: CoursePlan[] = [
  { instructor: 0, title: "TypeScript Fundamentals", subtitle: "Types, generics and safer JavaScript", category: "Programming", level: "BEGINNER", priceCents: 0, outcome: "PUBLISHED", sections: ["Getting started", "The type system", "Working with generics"] },
  { instructor: 0, title: "Building REST APIs with Express", subtitle: "Routing, validation and error handling", category: "Programming", level: "INTERMEDIATE", priceCents: 2999, outcome: "PUBLISHED", sections: ["HTTP basics", "Designing endpoints", "Validation and errors"] },
  { instructor: 0, title: "Kubernetes in Practice", subtitle: "Deploying and scaling containers", category: "DevOps", level: "ADVANCED", priceCents: 0, outcome: "DRAFT", sections: ["Clusters and nodes", "Deployments"] },
  { instructor: 1, title: "Practical SQL for Analysts", subtitle: "Queries, joins and aggregations", category: "Data", level: "INTERMEDIATE", priceCents: 0, outcome: "PUBLISHED", sections: ["SELECT and filtering", "Joins", "Grouping and window functions"] },
  { instructor: 1, title: "Intro to Digital Illustration", subtitle: "Shapes, colour and composition", category: "Design", level: "BEGINNER", priceCents: 0, outcome: "PUBLISHED", sections: ["Tools and canvas", "Colour theory"] },
  { instructor: 1, title: "Machine Learning Foundations", subtitle: "From linear models to evaluation", category: "Data", level: "ADVANCED", priceCents: 4999, outcome: "PENDING_REVIEW", sections: ["Supervised learning", "Model evaluation"] },
  { instructor: 1, title: "Product Photography at Home", subtitle: "Lighting and staging on a budget", category: "Design", level: "BEGINNER", priceCents: 1999, outcome: "REJECTED", sections: ["Light", "Staging"] },
];

async function reset() {
  const demoUsers = { email: { endsWith: `@${DEMO_DOMAIN}` } };
  const demoCourses = { instructor: demoUsers };
  const files = await prisma.videoAsset.findMany({
    where: { lesson: { section: { course: demoCourses } } },
    select: { storageKey: true, hlsKeys: true },
  });
  // Enrollment -> Course is RESTRICT, so enrollments go first.
  await prisma.enrollment.deleteMany({ where: { course: demoCourses } });
  await prisma.course.deleteMany({ where: demoCourses });
  await prisma.user.deleteMany({ where: demoUsers });
  await deleteStoredFiles(files.flatMap(assetFileKeys));
}

/**
 * Removes files in the local uploads folder that no VideoAsset references
 * (left over from earlier seeds, replaced uploads or interrupted runs), so
 * re-seeding does not pile up copies. Files of non-demo courses are kept.
 */
async function sweepOrphanedUploads() {
  if (storage.driver !== "LOCAL") return;
  const assets = await prisma.videoAsset.findMany({ where: { driver: "LOCAL" }, select: { storageKey: true, hlsKeys: true } });
  const result = await removeOrphanedFiles(env.UPLOADS_DIR, assets.flatMap(assetFileKeys));
  const mb = (result.removedBytes / 1024 ** 2).toFixed(1);
  console.log(`Uploads: removed ${result.removedFiles} unreferenced file(s) (${mb} MB), kept ${result.keptFiles} referenced by video assets.`);
}

async function createUser(role: Role, index: number, passwordHash: string): Promise<AuthUser> {
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();
  const email =
    role === "ADMIN"
      ? `admin@${DEMO_DOMAIN}`
      : `${firstName}.${lastName}.${index}@${DEMO_DOMAIN}`.toLowerCase().replace(/[^a-z0-9.@]/g, "");
  return prisma.user.create({
    data: { email, name: `${firstName} ${lastName}`, role, passwordHash },
    select: { id: true, email: true, name: true, role: true },
  });
}

interface SeedVideo {
  filePath: string;
  mimeType: VideoMimeType;
  sizeBytes: number;
}

async function loadSeedVideo(): Promise<SeedVideo | null> {
  const configured = process.env.SEED_VIDEO_PATH?.trim();
  if (!configured) return null;
  if (storage.driver !== "LOCAL") {
    // With S3 the browser uploads directly; the seed does not upload through the API.
    console.log("SEED_VIDEO_PATH ignored: videos can only be seeded with STORAGE_DRIVER=local.");
    return null;
  }
  const filePath = path.resolve(configured);
  const { size } = await stat(filePath);
  const handle = await open(filePath, "r");
  const head = Buffer.alloc(SIGNATURE_LENGTH);
  await handle.read(head, 0, SIGNATURE_LENGTH, 0);
  await handle.close();
  const mimeType = detectVideoType(head);
  if (!mimeType) throw new Error(`SEED_VIDEO_PATH is not an MP4 or WebM file: ${filePath}`);
  return { filePath, mimeType, sizeBytes: size };
}

function quizFor(topic: string) {
  const questionCount = faker.number.int({ min: 3, max: 5 });
  return {
    passingScore: 70,
    questions: Array.from({ length: questionCount }, (_, i) => {
      const type = (["SINGLE", "MULTIPLE", "TRUE_FALSE"] as const)[i % 3]!;
      if (type === "TRUE_FALSE") {
        const correct = faker.datatype.boolean();
        return {
          type,
          prompt: `True or false: ${faker.hacker.phrase()}`,
          options: [
            { text: "True", isCorrect: correct },
            { text: "False", isCorrect: !correct },
          ],
        };
      }
      const options = faker.helpers.uniqueArray(() => faker.hacker.noun(), 4).map((text) => ({ text, isCorrect: false }));
      const correctCount = type === "SINGLE" ? 1 : faker.number.int({ min: 2, max: 3 });
      for (const index of faker.helpers.arrayElements([0, 1, 2, 3], correctCount)) options[index]!.isCorrect = true;
      return { type, prompt: `${topic}: ${faker.lorem.sentence({ min: 6, max: 10 }).replace(/\.$/, "?")}`, options };
    }),
  };
}

async function buildCourse(plan: CoursePlan, instructor: AuthUser, video: SeedVideo | null) {
  const course = await courses.create(instructor.id, {
    title: plan.title,
    subtitle: plan.subtitle,
    description: faker.lorem.paragraphs(2),
    category: plan.category,
    level: plan.level,
    priceCents: plan.priceCents,
  });

  for (const [sIndex, sectionTitle] of plan.sections.entries()) {
    const section = await curriculum.createSection(course.id, instructor.id, sectionTitle);
    // A video lesson is included when a seed video exists, or in drafts (where a
    // missing upload is an honest "still to do").
    const withVideo = video !== null || plan.outcome === "DRAFT";
    const lessonTypes = [
      ...(withVideo ? (["VIDEO"] as const) : []),
      "TEXT" as const,
      ...(sIndex % 2 === 0 ? (["TEXT"] as const) : []),
      "QUIZ" as const,
    ];

    for (const type of lessonTypes) {
      const lesson = await curriculum.createLesson(section.id, instructor.id, {
        title: type === "QUIZ" ? `${sectionTitle} quiz` : faker.lorem.sentence({ min: 3, max: 6 }).replace(/\.$/, ""),
        type,
        textContent: type === "TEXT" ? faker.lorem.paragraphs(4, "\n\n") : null,
        durationSeconds: type === "VIDEO" ? faker.number.int({ min: 180, max: 1200 }) : type === "TEXT" ? faker.number.int({ min: 120, max: 600 }) : null,
      });
      if (type === "QUIZ") await quizzes.save(lesson.id, instructor.id, quizFor(sectionTitle));
      if (type === "VIDEO" && video) {
        const { asset } = await videos.createUpload(lesson.id, instructor.id, {
          fileName: path.basename(video.filePath),
          mimeType: video.mimeType,
          sizeBytes: video.sizeBytes,
        });
        await videos.receiveContent(asset.id, instructor.id, video.mimeType, createReadStream(video.filePath));
      }
    }
  }
  return course;
}

async function applyOutcome(courseId: string, plan: CoursePlan, instructor: AuthUser) {
  if (plan.outcome === "DRAFT") return;
  await courses.submitForReview(courseId, instructor.id);
  if (plan.outcome === "PUBLISHED") await review.approve(courseId);
  if (plan.outcome === "REJECTED") {
    await review.reject(courseId, "Several lessons are very short. Please expand the lighting section with worked examples.");
  }
}

/** Enrolls a student and works through the first lessons, as a real learner would. */
async function study(student: AuthUser, courseId: string) {
  await catalog.enroll(courseId, student.id);
  const lessons = await prisma.lesson.findMany({
    where: { section: { courseId } },
    orderBy: [{ section: { position: "asc" } }, { position: "asc" }],
    include: { quiz: { include: { questions: { include: { options: true } } } } },
  });
  const stopAt = faker.number.int({ min: 0, max: lessons.length });

  for (const [index, lesson] of lessons.entries()) {
    if (index >= stopAt) {
      // Part-way through the next video.
      if (lesson.type === "VIDEO" && lesson.durationSeconds) {
        await learning.saveVideoPosition(lesson.id, student, faker.number.int({ min: 10, max: lesson.durationSeconds - 1 }));
      }
      break;
    }
    if (lesson.type === "QUIZ" && lesson.quiz) {
      const answer = (pick: boolean) =>
        lesson.quiz!.questions.map((q) => ({
          questionId: q.id,
          optionIds: q.options.filter((o) => o.isCorrect === pick).map((o) => o.id).slice(0, q.type === "MULTIPLE" ? undefined : 1),
        }));
      // Some students fail once before passing.
      if (faker.datatype.boolean({ probability: 0.3 })) await quizzes.submitAttempt(lesson.id, student, { answers: answer(false) });
      await quizzes.submitAttempt(lesson.id, student, { answers: answer(true) });
    } else {
      await learning.completeLesson(lesson.id, student);
    }
  }
}

async function main() {
  await reset();
  const video = await loadSeedVideo();
  const passwordHash = await argon2.hash(password!, { type: argon2.argon2id });

  const admin = await createUser("ADMIN", 0, passwordHash);
  const instructors = [await createUser("INSTRUCTOR", 1, passwordHash), await createUser("INSTRUCTOR", 2, passwordHash)];
  const students: AuthUser[] = [];
  for (let i = 0; i < STUDENT_COUNT; i++) students.push(await createUser("STUDENT", 10 + i, passwordHash));

  const created: { plan: CoursePlan; id: string }[] = [];
  for (const plan of COURSES) {
    const instructor = instructors[plan.instructor]!;
    const course = await buildCourse(plan, instructor, video);
    await applyOutcome(course.id, plan, instructor);
    created.push({ plan, id: course.id });
  }

  // P0 has free enrollment only, so students enroll in the free published courses.
  const freePublished = created.filter((c) => c.plan.outcome === "PUBLISHED" && c.plan.priceCents === 0);
  for (const student of students) {
    const picks = faker.helpers.arrayElements(freePublished, { min: 1, max: freePublished.length });
    for (const course of picks) await study(student, course.id);
  }

  console.log("Seeded demo data. Log in with any of these accounts (password = SEED_USER_PASSWORD):");
  for (const user of [admin, ...instructors, ...students]) console.log(`  ${user.role.padEnd(10)} ${user.email}`);
  console.log("Courses:");
  for (const c of created) console.log(`  ${c.plan.outcome.padEnd(14)} ${c.plan.priceCents ? `₹${(c.plan.priceCents / 100).toFixed(2)}` : "free"}\t${c.plan.title}`);
  console.log(video ? `Video lessons use ${video.filePath} (queued for transcoding; run \`npm run worker\`)` : "SEED_VIDEO_PATH not set: published courses have no video lessons.");
  console.log(`Enrollments: ${await prisma.enrollment.count({ where: { user: { email: { endsWith: `@${DEMO_DOMAIN}` } } } })}`);
  await sweepOrphanedUploads();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeTranscodeQueue();
    await prisma.$disconnect();
  });
