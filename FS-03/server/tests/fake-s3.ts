import { generateKeyPairSync } from "node:crypto";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { S3Storage } from "../src/storage/s3.js";

/**
 * An S3Storage whose client keeps objects in memory, for tests of the S3 flow.
 * Presigning still runs the real SDK signer (with dummy credentials) because it
 * does not call `send`.
 */
export const BUCKET = "fs03-test-bucket";
export const CLOUDFRONT_DOMAIN = "media.example.test";
export const KEY_PAIR_ID = "KTESTKEYPAIRID";
export const UPLOAD_TTL = 900;
export const PLAYBACK_TTL = 1800;

export const cloudFrontKeys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});

export const objects = new Map<string, { body: Buffer; contentType: string; cacheControl?: string }>();

const missing = () => Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });

const client = new S3Client({
  region: "ap-southeast-1",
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
    // Like the SDK's Node.js body: a readable stream that can also be read in one go.
    return { Body: Object.assign(Readable.from([body]), { transformToByteArray: async () => new Uint8Array(body) }) };
  }
  if (command instanceof PutObjectCommand) {
    const input = command.input;
    const chunks: Buffer[] = [];
    if (Buffer.isBuffer(input.Body)) chunks.push(input.Body);
    else for await (const chunk of input.Body as Readable) chunks.push(Buffer.from(chunk));
    objects.set(input.Key!, { body: Buffer.concat(chunks), contentType: input.ContentType!, cacheControl: input.CacheControl });
    return {};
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
  cloudFront: {
    domain: CLOUDFRONT_DOMAIN,
    keyPairId: KEY_PAIR_ID,
    privateKeyPem: cloudFrontKeys.privateKey,
    urlTtlSeconds: PLAYBACK_TTL,
  },
});

/** The object key a presigned S3 URL points at (virtual-hosted style). */
export const keyOf = (presignedUrl: string) => decodeURIComponent(new URL(presignedUrl).pathname.slice(1));

/**
 * Stands in for the browser's PUT: checks what S3 would check for a URL signed with
 * Content-Type and Content-Length, then stores the bytes.
 */
export async function browserPut(target: { url: string; headers: Record<string, string> }, file: Buffer, contentType?: string) {
  const url = new URL(target.url);
  const signed = url.searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
  if (!signed.includes("content-length") || !signed.includes("content-type")) throw new Error("upload URL does not sign size and type");
  objects.set(keyOf(target.url), { body: file, contentType: contentType ?? target.headers["Content-Type"]! });
}

/** CloudFront's URL-safe base64 back to standard base64. */
export const fromCloudFrontBase64 = (value: string) => value.replace(/-/g, "+").replace(/_/g, "=").replace(/~/g, "/");
