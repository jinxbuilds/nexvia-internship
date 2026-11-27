import { randomBytes } from "node:crypto";
import { env } from "../../config/env.js";
import { Prisma } from "../../generated/prisma/client.js";
import { conflict, notFound } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { prisma, type Db } from "../../lib/prisma.js";
import { courseProgress } from "../../lib/progress.js";
import { enqueueCertificate } from "../../queue/certificate-queue.js";
import { storage, type StorageService } from "../../storage/index.js";
import type { AuthUser } from "../../types/express.js";
import { renderCertificate } from "./certificate-pdf.js";

// Crockford-style alphabet: no 0/O/1/I/L, so a code read aloud or copied by hand is unambiguous.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

/** FS3-XXXX-XXXX-XXXX: 12 characters from a 30-letter alphabet (about 59 bits), from a CSPRNG. */
export function generateCode(): string {
  const bytes = randomBytes(12);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  return `FS3-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export const CODE_PATTERN = /^FS3-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export const certificateKey = (certificateId: string) => `certificates/${certificateId}.pdf`;

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * Issues the student's certificate once they have completed every lesson of an enrolled course,
 * and queues its PDF. Safe to call after every completion: it does nothing below 100 %, and a
 * second call returns the existing certificate. It never throws, because a certificate problem
 * must not fail the lesson completion that triggered it (reconciliation retries later).
 */
export async function issueIfComplete(userId: string, courseId: string, db: Db = prisma) {
  try {
    const progress = await courseProgress(userId, courseId, db);
    if (progress.totalLessons === 0 || progress.percent < 100) return null;

    const enrollment = await db.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: { user: { select: { name: true } }, course: { select: { title: true, instructor: { select: { name: true } } } } },
    });
    if (!enrollment) return null;

    let certificate = await db.certificate.findUnique({ where: { userId_courseId: { userId, courseId } } });
    if (!certificate) {
      try {
        certificate = await db.certificate.create({
          data: {
            userId,
            courseId,
            code: generateCode(),
            studentName: enrollment.user.name,
            courseTitle: enrollment.course.title,
            instructorName: enrollment.course.instructor.name,
          },
        });
        logger.info({ certificateId: certificate.id, courseId }, "certificate issued");
      } catch (err) {
        // A concurrent completion issued it first.
        if (!isUniqueViolation(err)) throw err;
        certificate = await db.certificate.findUniqueOrThrow({ where: { userId_courseId: { userId, courseId } } });
      }
    }
    if (!certificate.storageKey) await enqueueCertificate(certificate.id);
    return certificate;
  } catch (err) {
    logger.error({ err, userId, courseId }, "could not issue the certificate");
    return null;
  }
}

/**
 * The job: renders the PDF and stores it under certificates/. The key is derived from the
 * certificate id, so a retry overwrites instead of duplicating, and a finished one is skipped.
 */
export async function generateCertificate(certificateId: string, store: StorageService = storage) {
  const certificate = await prisma.certificate.findUnique({ where: { id: certificateId } });
  if (!certificate) return { status: "missing" as const };
  if (certificate.storageKey) return { status: "already-generated" as const, key: certificate.storageKey };

  const base = env.APP_BASE_URL?.replace(/\/$/, "");
  const pdf = await renderCertificate({
    studentName: certificate.studentName,
    courseTitle: certificate.courseTitle,
    instructorName: certificate.instructorName,
    issuedAt: certificate.issuedAt,
    code: certificate.code,
    verifyUrl: base ? `${base}/verify/${certificate.code}` : null,
  });
  const key = certificateKey(certificate.id);
  await store.putObject(key, pdf, "application/pdf");
  await prisma.certificate.update({ where: { id: certificate.id }, data: { storageKey: key, generatedAt: new Date() } });
  logger.info({ certificateId, bytes: pdf.length }, "certificate generated");
  return { status: "generated" as const, key };
}

/** Queues every certificate whose PDF is missing (Redis keeps no data across restarts, and a first enqueue may have failed). */
export async function reconcileCertificates(): Promise<number> {
  const pending = await prisma.certificate.findMany({ where: { storageKey: null }, select: { id: true }, take: 500 });
  for (const { id } of pending) await enqueueCertificate(id);
  return pending.length;
}

const certificateSummary = { id: true, code: true, issuedAt: true, storageKey: true } as const;

/** The caller's certificate for a course, or null (the course may not be complete yet). */
export async function mine(userId: string, courseId: string) {
  const c = await prisma.certificate.findUnique({ where: { userId_courseId: { userId, courseId } }, select: certificateSummary });
  return { certificate: c ? { id: c.id, code: c.code, issuedAt: c.issuedAt, ready: Boolean(c.storageKey) } : null };
}

async function ownedCertificate(certificateId: string, user: AuthUser) {
  const c = await prisma.certificate.findFirst({ where: { id: certificateId, userId: user.id } });
  if (!c) throw notFound("Certificate");
  return c;
}

/** A short-lived link to the PDF, for its owner only. */
export async function downloadLink(certificateId: string, user: AuthUser) {
  const c = await ownedCertificate(certificateId, user);
  if (!c.storageKey) throw conflict("Your certificate is still being prepared; try again in a moment", "CERTIFICATE_NOT_READY");
  const fileName = `certificate-${c.code}.pdf`;
  const signed = await storage.downloadUrl(c.storageKey, { fileName, ttlSeconds: env.CERTIFICATE_URL_TTL_SECONDS });
  return signed
    ? { url: signed.url, expiresAt: signed.expiresAt.toISOString(), fileName }
    : { url: `/api/certificates/${c.id}/file`, expiresAt: null, fileName };
}

/** The PDF bytes, for drivers without direct URLs (local development). */
export async function fileFor(certificateId: string, user: AuthUser) {
  const c = await ownedCertificate(certificateId, user);
  if (!c.storageKey) throw conflict("Your certificate is still being prepared; try again in a moment", "CERTIFICATE_NOT_READY");
  return { fileName: `certificate-${c.code}.pdf`, body: await storage.getObject(c.storageKey) };
}

/** Public check of a code: what the certificate says, and nothing else about the student. */
export async function verify(code: string) {
  const normalised = code.trim().toUpperCase();
  if (!CODE_PATTERN.test(normalised)) throw notFound("Certificate");
  const c = await prisma.certificate.findUnique({ where: { code: normalised } });
  if (!c) throw notFound("Certificate");
  return {
    valid: true as const,
    code: c.code,
    studentName: c.studentName,
    courseTitle: c.courseTitle,
    instructorName: c.instructorName,
    issuedAt: c.issuedAt,
  };
}
