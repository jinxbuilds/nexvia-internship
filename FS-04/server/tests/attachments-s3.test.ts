/** Attachments with the S3 driver, against an in-memory S3 client (presigning is real). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { BUCKET, browserPut, DOWNLOAD_TTL, keyOf, objects, REGION, UPLOAD_TTL } from "./fake-s3.js";
import { createIssue, PNG_BYTES, setupWorkspace } from "./helpers.js";

vi.mock("../src/storage/index.js", async () => {
  const fake = await import("./fake-s3.js");
  return {
    storage: fake.s3Storage,
    localDisk: null,
    deleteStoredFiles: async (keys: string[]) => {
      for (const key of keys) await fake.s3Storage.delete(key);
    },
  };
});

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(200, 0x20)]);

async function setup(name = "S3a", key = "STH") {
  const ctx = await setupWorkspace(name, key);
  const issue = await createIssue(ctx.owner, ctx.workspace.slug, ctx.project.id);
  return { ...ctx, issue, url: `${ctx.base}/issues/${issue.id}/attachments` };
}

beforeEach(() => objects.clear());

describe("attachments (S3 driver)", () => {
  it("issues a presigned PUT that signs size and type, under the tenant's key prefix", async () => {
    const { owner, workspace, issue, url } = await setup();
    const res = await owner.agent.post(url).send({ fileName: "Q3 report.pdf", contentType: "application/pdf", sizeBytes: PDF.length });
    expect(res.status).toBe(201);
    const { attachment, upload } = res.body;

    const put = new URL(upload.url);
    expect(put.protocol).toBe("https:");
    expect(put.host).toBe(`${BUCKET}.s3.${REGION}.amazonaws.com`);
    expect(keyOf(upload.url)).toBe(`workspaces/${workspace.id}/issues/${issue.id}/${attachment.id}/Q3_report.pdf`);
    expect(put.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(put.searchParams.get("X-Amz-Expires")).toBe(String(UPLOAD_TTL));
    expect(put.searchParams.get("X-Amz-Credential")).toContain(`/${REGION}/s3/aws4_request`);
    expect([...put.searchParams.keys()].some((k) => k.toLowerCase().includes("checksum"))).toBe(false);
    expect(upload).toMatchObject({
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      confirmUrl: `/api/w/${workspace.slug}/attachments/${attachment.id}/confirm`,
    });

    // The API does not accept the bytes itself when S3 is active.
    const direct = await owner.agent
      .put(`/api/w/${workspace.slug}/attachments/${attachment.id}/content`)
      .set("Content-Type", "application/octet-stream")
      .send(PDF);
    expect(direct.status).toBe(409);
    expect(direct.body.error.code).toBe("DIRECT_UPLOAD_REQUIRED");
  });

  it("confirms only an uploaded object of the declared size and type", async () => {
    const { owner, base, url } = await setup();
    const start = async (fileName: string, contentType: string, size: number) =>
      (await owner.agent.post(url).send({ fileName, contentType, sizeBytes: size })).body;
    const confirm = (id: string) => owner.agent.post(`${base}/attachments/${id}/confirm`).send({});

    const pdf = await start("a.pdf", "application/pdf", PDF.length);
    const missing = await confirm(pdf.attachment.id);
    expect(missing.status).toBe(409);
    expect(missing.body.error.code).toBe("UPLOAD_NOT_FOUND");

    browserPut(pdf.upload, PDF);
    const ok = await confirm(pdf.attachment.id);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: "READY", fileName: "a.pdf" });
    expect((await confirm(pdf.attachment.id)).status).toBe(404); // no longer pending

    const wrongSize = await start("b.pdf", "application/pdf", PDF.length);
    browserPut(wrongSize.upload, PDF.subarray(0, 50));
    expect((await confirm(wrongSize.attachment.id)).status).toBe(400);
    expect(objects.has(keyOf(wrongSize.upload.url))).toBe(false);

    const fakePng = await start("c.png", "image/png", PNG_BYTES.length);
    browserPut(fakePng.upload, Buffer.alloc(PNG_BYTES.length, 0x41));
    const bad = await confirm(fakePng.attachment.id);
    expect(bad.status).toBe(415);
    expect(objects.has(keyOf(fakePng.upload.url))).toBe(false);
  });

  it("issues a short-lived presigned GET that forces a download", async () => {
    const { owner, base, url } = await setup();
    const { attachment, upload } = (
      await owner.agent.post(url).send({ fileName: "Plan “v2”.pdf", contentType: "application/pdf", sizeBytes: PDF.length })
    ).body;
    browserPut(upload, PDF);
    await owner.agent.post(`${base}/attachments/${attachment.id}/confirm`).send({}).expect(200);

    const res = await owner.agent.get(`${base}/attachments/${attachment.id}/download`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const get = new URL(res.body.url);
    expect(get.host).toBe(`${BUCKET}.s3.${REGION}.amazonaws.com`);
    expect(keyOf(res.body.url)).toBe(keyOf(upload.url));
    expect(get.searchParams.get("X-Amz-Expires")).toBe(String(DOWNLOAD_TTL));
    expect(get.searchParams.get("response-content-type")).toBe("application/pdf");
    expect(get.searchParams.get("response-content-disposition")).toBe(
      `attachment; filename="Plan _v2_.pdf"; filename*=UTF-8''Plan%20%E2%80%9Cv2%E2%80%9D.pdf`,
    );
    const expiresIn = new Date(res.body.expiresAt).getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(0);
    expect(expiresIn).toBeLessThanOrEqual(DOWNLOAD_TTL * 1000);
  });

  it("never gives another workspace's attachment or a URL for it", async () => {
    const a = await setup("S3Alpha", "SAA");
    const b = await setup("S3Beta", "SBB");
    const { attachment, upload } = (
      await b.owner.agent.post(b.url).send({ fileName: "secret.pdf", contentType: "application/pdf", sizeBytes: PDF.length })
    ).body;
    browserPut(upload, PDF);
    await b.owner.agent.post(`${b.base}/attachments/${attachment.id}/confirm`).send({}).expect(200);

    for (const res of [
      await a.owner.agent.get(`${a.base}/attachments/${attachment.id}/download`),
      await a.owner.agent.get(`${b.base}/attachments/${attachment.id}/download`),
      await a.owner.agent.get(`${a.base}/issues/${b.issue.id}/attachments`),
      await a.owner.agent.post(`${a.base}/attachments/${attachment.id}/confirm`).send({}),
      await a.owner.agent.delete(`${a.base}/attachments/${attachment.id}`),
    ]) {
      expect(res.status).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain("amazonaws.com");
      expect(res.body.url).toBeUndefined();
    }
    // Uploading onto B's issue from A's workspace is refused too.
    const cross = await a.owner.agent
      .post(`${a.base}/issues/${b.issue.id}/attachments`)
      .send({ fileName: "x.pdf", contentType: "application/pdf", sizeBytes: 10 });
    expect(cross.status).toBe(404);
    expect(objects.size).toBe(1);
    expect(await prisma.attachment.count({ where: { workspaceId: a.workspace.id } })).toBe(0);
  });

  it("deletes the S3 object with the attachment and with its issue", async () => {
    const { owner, workspace, base, project, url } = await setup();
    const upload = async (issueUrl: string) => {
      const res = (await owner.agent.post(issueUrl).send({ fileName: "a.pdf", contentType: "application/pdf", sizeBytes: PDF.length }))
        .body;
      browserPut(res.upload, PDF);
      await owner.agent.post(`${base}/attachments/${res.attachment.id}/confirm`).send({}).expect(200);
      return { id: res.attachment.id as string, key: keyOf(res.upload.url) };
    };
    const one = await upload(url);
    await owner.agent.delete(`${base}/attachments/${one.id}`).expect(204);
    expect(objects.has(one.key)).toBe(false);

    const issue = await createIssue(owner, workspace.slug, project.id);
    const two = await upload(`${base}/issues/${issue.id}/attachments`);
    expect(objects.has(two.key)).toBe(true);
    await owner.agent.delete(`${base}/issues/${issue.id}`).expect(204);
    expect(objects.has(two.key)).toBe(false);
  });
});
