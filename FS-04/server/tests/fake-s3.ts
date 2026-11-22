import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { S3Storage } from "../src/storage/s3.js";

/**
 * An S3Storage whose client keeps objects in memory, for tests of the S3 flow.
 * Presigning still runs the real SDK signer (with dummy credentials) because it
 * does not call `send`.
 */
export const BUCKET = "fs04-test-attachments";
export const REGION = "ap-southeast-2";
export const UPLOAD_TTL = 300;
export const DOWNLOAD_TTL = 60;

export const objects = new Map<string, { body: Buffer; contentType: string }>();

const missing = () => Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });

const client = new S3Client({
  region: REGION,
  credentials: { accessKeyId: "AKIAFAKEFORTESTS", secretAccessKey: "fake-secret-for-tests" },
  requestChecksumCalculation: "WHEN_REQUIRED",
});

client.send = (async (command: unknown) => {
  if (command instanceof HeadObjectCommand) {
    const obj = objects.get(command.input.Key!);
    if (!obj) throw missing();
    return { ContentLength: obj.body.length, ContentType: obj.contentType };
  }
  if (command instanceof GetObjectCommand) {
    const obj = objects.get(command.input.Key!);
    if (!obj) throw missing();
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(command.input.Range ?? "") ?? [];
    const body = start === undefined ? obj.body : obj.body.subarray(Number(start), Number(end) + 1);
    return { Body: { transformToByteArray: async () => new Uint8Array(body) } };
  }
  if (command instanceof DeleteObjectCommand) {
    objects.delete(command.input.Key!);
    return {};
  }
  throw new Error(`fake S3 does not handle ${(command as object).constructor.name}`);
}) as S3Client["send"];

export const s3Storage = new S3Storage(client, {
  bucket: BUCKET,
  uploadUrlTtlSeconds: UPLOAD_TTL,
  downloadUrlTtlSeconds: DOWNLOAD_TTL,
});

/** The object key a presigned S3 URL points at (virtual-hosted style). */
export const keyOf = (presignedUrl: string) => decodeURIComponent(new URL(presignedUrl).pathname.slice(1));

/**
 * Stands in for the browser's PUT: checks that the URL signs size and type (as S3
 * would enforce), then stores the bytes.
 */
export function browserPut(target: { url: string; headers: Record<string, string> }, file: Buffer) {
  const signed = new URL(target.url).searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
  if (!signed.includes("content-length") || !signed.includes("content-type")) {
    throw new Error("upload URL does not sign size and type");
  }
  objects.set(keyOf(target.url), { body: file, contentType: target.headers["Content-Type"]! });
}
