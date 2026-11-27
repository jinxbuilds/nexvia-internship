import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { certificateQueue, closeCertificateQueue, startCertificateWorker } from "../src/queue/certificate-queue.js";
import {
  CODE_PATTERN,
  certificateKey,
  generateCode,
  generateCertificate,
  issueIfComplete,
  reconcileCertificates,
} from "../src/modules/certificates/certificates.service.js";
import { renderCertificate } from "../src/modules/certificates/certificate-pdf.js";
import { storage } from "../src/storage/index.js";
import { answersFor, app, enroll, publishedCourse, registerUser, type TestUser } from "./helpers.js";
import { keyOf, objects, s3Storage } from "./fake-s3.js";

type Published = Awaited<ReturnType<typeof publishedCourse>>;

/** Completes the text and video lessons through the API, leaving only the quiz. */
async function completeAllButQuiz(student: TestUser, c: Published) {
  expect((await student.agent.post(`/api/lessons/${c.lessons.text}/complete`)).status).toBe(200);
  expect((await student.agent.post(`/api/lessons/${c.lessons.video}/complete`)).status).toBe(200);
}

async function passQuiz(student: TestUser, c: Published) {
  const res = await student.agent.post(`/api/lessons/${c.lessons.quiz}/quiz/attempts`).send({ answers: answersFor(c.quiz, "correct") });
  expect(res.status).toBe(201);
  return res;
}

async function finishedCourse(name = "Priya Sharma") {
  const c = await publishedCourse();
  const student = await registerUser("STUDENT", name);
  await enroll(student, c.course.id);
  await completeAllButQuiz(student, c);
  await passQuiz(student, c);
  const certificate = await prisma.certificate.findFirstOrThrow({ where: { userId: student.id } });
  return { c, student, certificate };
}

describe("certificate trigger", () => {
  it("is not issued until the last lesson is complete", async () => {
    const c = await publishedCourse();
    const student = await registerUser("STUDENT");
    await enroll(student, c.course.id);

    await completeAllButQuiz(student, c);
    expect(await prisma.certificate.count()).toBe(0);
    expect((await student.agent.get(`/api/learn/courses/${c.course.id}/certificate`)).body).toEqual({ certificate: null });

    // A failed quiz attempt does not complete the course either.
    await student.agent.post(`/api/lessons/${c.lessons.quiz}/quiz/attempts`).send({ answers: answersFor(c.quiz, "wrong") });
    expect(await prisma.certificate.count()).toBe(0);
  });

  it("is issued at 100 %, with a verification code and a queued job", async () => {
    const { c, student, certificate } = await finishedCourse("Priya Sharma");
    expect(certificate).toMatchObject({
      userId: student.id,
      courseId: c.course.id,
      studentName: "Priya Sharma",
      courseTitle: c.course.title,
      storageKey: null,
    });
    expect(certificate.code).toMatch(CODE_PATTERN);
    expect(await certificateQueue().getJob(certificate.id)).toBeTruthy();

    const mine = await student.agent.get(`/api/learn/courses/${c.course.id}/certificate`);
    expect(mine.body.certificate).toMatchObject({ id: certificate.id, code: certificate.code, ready: false });
    const enrollments = await student.agent.get("/api/learn/enrollments");
    expect(enrollments.body.data[0].certificate).toMatchObject({ id: certificate.id, ready: false });
  });

  it("is issued once, however often completion is reported", async () => {
    const { c, student, certificate } = await finishedCourse();
    await student.agent.post(`/api/lessons/${c.lessons.text}/complete`);
    await passQuiz(student, c);
    const [again, concurrent] = await Promise.all([issueIfComplete(student.id, c.course.id), issueIfComplete(student.id, c.course.id)]);
    expect(again?.id).toBe(certificate.id);
    expect(concurrent?.id).toBe(certificate.id);
    expect(await prisma.certificate.count()).toBe(1);
  });

  it("is not issued to someone who is not enrolled", async () => {
    const c = await publishedCourse();
    const outsider = await registerUser("STUDENT");
    for (const lessonId of Object.values(c.lessons)) await prisma.lessonProgress.create({ data: { userId: outsider.id, lessonId, completedAt: new Date() } });
    expect(await issueIfComplete(outsider.id, c.course.id)).toBeNull();
    expect(await prisma.certificate.count()).toBe(0);
  });
});

describe("certificate PDF job", () => {
  it("stores a PDF under certificates/ and records where", async () => {
    const { certificate } = await finishedCourse("Priya Sharma");
    const result = await generateCertificate(certificate.id);
    expect(result).toEqual({ status: "generated", key: certificateKey(certificate.id) });

    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: certificate.id } });
    expect(row.storageKey).toBe(`certificates/${certificate.id}.pdf`);
    expect(row.generatedAt).toBeInstanceOf(Date);

    const pdf = await storage.getObject(row.storageKey!);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("running it again does not generate a second file", async () => {
    const { certificate } = await finishedCourse();
    await generateCertificate(certificate.id);
    const first = await prisma.certificate.findUniqueOrThrow({ where: { id: certificate.id } });
    expect(await generateCertificate(certificate.id)).toEqual({ status: "already-generated", key: first.storageKey });
    expect((await prisma.certificate.findUniqueOrThrow({ where: { id: certificate.id } })).generatedAt).toEqual(first.generatedAt);
  });

  it("copes with names the standard PDF fonts cannot draw", async () => {
    const pdf = await renderCertificate({
      studentName: "Zoë Łukasz 张伟 ".repeat(4),
      courseTitle: "A very long course title that needs to shrink to fit on the page ".repeat(2),
      instructorName: "Ivy Instructor",
      issuedAt: new Date("2026-11-27T10:00:00Z"),
      code: "FS3-ABCD-EFGH-JKMN",
      verifyUrl: "https://fs03.example.test/verify/FS3-ABCD-EFGH-JKMN",
    });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("writes to S3 under certificates/ and signs a short-lived download URL", async () => {
    const { certificate } = await finishedCourse();
    await generateCertificate(certificate.id, s3Storage);
    expect(objects.get(`certificates/${certificate.id}.pdf`)?.contentType).toBe("application/pdf");

    const signed = await s3Storage.downloadUrl(`certificates/${certificate.id}.pdf`, { fileName: "certificate-FS3-X.pdf", ttlSeconds: 300 });
    const url = new URL(signed!.url);
    expect(keyOf(signed!.url)).toBe(`certificates/${certificate.id}.pdf`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("response-content-disposition")).toContain("attachment");
    expect(signed!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);
    objects.delete(`certificates/${certificate.id}.pdf`);
  });

  it("the worker started in the API process turns a queued job into a stored PDF", async () => {
    const { certificate } = await finishedCourse();
    startCertificateWorker((id) => generateCertificate(id));
    try {
      await expect
        .poll(async () => (await prisma.certificate.findUniqueOrThrow({ where: { id: certificate.id } })).storageKey, { timeout: 10_000 })
        .toBe(certificateKey(certificate.id));
    } finally {
      await closeCertificateQueue();
    }
  });

  it("reconciliation queues certificates that still have no PDF", async () => {
    const { certificate } = await finishedCourse();
    await (await certificateQueue().getJob(certificate.id))!.remove();
    expect(await certificateQueue().getJob(certificate.id)).toBeFalsy();

    expect(await reconcileCertificates()).toBe(1);
    expect(await certificateQueue().getJob(certificate.id)).toBeTruthy();

    await generateCertificate(certificate.id);
    expect(await reconcileCertificates()).toBe(0);
  });
});

describe("certificate download", () => {
  it("is refused until the PDF exists", async () => {
    const { student, certificate } = await finishedCourse();
    const res = await student.agent.get(`/api/certificates/${certificate.id}/download`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CERTIFICATE_NOT_READY");
  });

  it("gives the owner a link to the PDF", async () => {
    const { student, certificate } = await finishedCourse();
    await generateCertificate(certificate.id);
    const res = await student.agent.get(`/api/certificates/${certificate.id}/download`);
    expect(res.status).toBe(200);
    expect(res.body.fileName).toBe(`certificate-${certificate.code}.pdf`);

    // The local driver has no direct URLs, so the link is the API's own file route.
    const file = await student.agent.get(res.body.url);
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toContain("application/pdf");
    expect(file.headers["content-disposition"]).toContain(certificate.code);
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("refuses everyone but the owner, and signed-out visitors", async () => {
    const { certificate } = await finishedCourse();
    await generateCertificate(certificate.id);
    const other = await registerUser("STUDENT");
    expect((await other.agent.get(`/api/certificates/${certificate.id}/download`)).status).toBe(404);
    expect((await other.agent.get(`/api/certificates/${certificate.id}/file`)).status).toBe(404);
    const anonymous = await registerUser("STUDENT");
    await anonymous.agent.post("/api/auth/logout");
    expect((await anonymous.agent.get(`/api/certificates/${certificate.id}/download`)).status).toBe(401);
  });
});

describe("certificate verification", () => {
  it("confirms a real code publicly, without exposing the student's account", async () => {
    const { c, student, certificate } = await finishedCourse("Priya Sharma");
    const res = await request(app).get(`/api/certificates/verify/${certificate.code}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      valid: true,
      code: certificate.code,
      studentName: "Priya Sharma",
      courseTitle: c.course.title,
      instructorName: c.instructor.name,
    });
    expect(res.body.issuedAt).toBeTruthy();
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(student.email);
    expect(text).not.toContain(student.id);
  });

  it("accepts the code in lower case and padded, and refuses unknown or malformed codes", async () => {
    const { certificate } = await finishedCourse();
    expect((await request(app).get(`/api/certificates/verify/${encodeURIComponent(` ${certificate.code.toLowerCase()} `)}`)).status).toBe(200);

    let unknown = generateCode();
    if (unknown === certificate.code) unknown = generateCode();
    expect((await request(app).get(`/api/certificates/verify/${unknown}`)).status).toBe(404);
    for (const bad of ["x", "FS3-ABC", "'; DROP TABLE", "FS3-ABCD-EFGH-JKM0"]) {
      expect((await request(app).get(`/api/certificates/verify/${encodeURIComponent(bad)}`)).status).toBe(404);
    }
  });

  it("generates well-formed codes without ambiguous characters", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateCode();
      expect(code).toMatch(CODE_PATTERN);
      expect(code).not.toMatch(/[01OIL]/);
      seen.add(code);
    }
    expect(seen.size).toBe(200);
  });
});
