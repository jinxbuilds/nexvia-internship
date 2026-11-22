/** Attachments with the local-disk driver (the default in development and tests). */
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { removeStaleAttachments } from "../src/modules/attachments/attachments.service.js";
import {
  addMember,
  createIssue,
  createProject,
  PNG_BYTES,
  registerUser,
  setupWorkspace,
  uploadAttachment,
} from "./helpers.js";

const fileOnDisk = (key: string) => existsSync(path.resolve(env.UPLOADS_DIR, key));

async function setup() {
  const ctx = await setupWorkspace("Att", "ATT");
  const issue = await createIssue(ctx.owner, ctx.workspace.slug, ctx.project.id);
  return { ...ctx, issue, url: `${ctx.base}/issues/${issue.id}/attachments` };
}

describe("attachments (local driver)", () => {
  it("uploads, lists, downloads as an attachment and audits", async () => {
    const { owner, workspace, base, issue, url } = await setup();
    const req = await owner.agent
      .post(url)
      .send({ fileName: "Résumé final.png", contentType: "image/png", sizeBytes: PNG_BYTES.length });
    expect(req.status).toBe(201);
    const id = req.body.attachment.id as string;
    expect(req.body.attachment).toMatchObject({ status: "PENDING", fileName: "Résumé final.png" });
    expect(req.body.upload).toEqual({
      method: "PUT",
      url: `/api/w/${workspace.slug}/attachments/${id}/content`,
      headers: { "Content-Type": "application/octet-stream" },
      confirmUrl: null,
    });
    // Pending uploads are not listed.
    expect((await owner.agent.get(url)).body.data).toEqual([]);

    const row = await prisma.attachment.findUniqueOrThrow({ where: { id } });
    expect(row.storageKey).toBe(`workspaces/${workspace.id}/issues/${issue.id}/${id}/Resume_final.png`);

    const put = await owner.agent.put(req.body.upload.url).set("Content-Type", "application/octet-stream").send(PNG_BYTES);
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ id, status: "READY", uploader: { id: owner.id } });
    expect(put.body.storageKey).toBeUndefined();

    const listed = await owner.agent.get(url);
    expect(listed.body.data.map((a: { id: string }) => a.id)).toEqual([id]);

    const link = await owner.agent.get(`${base}/attachments/${id}/download`);
    expect(link.status).toBe(200);
    expect(link.body.url).toBe(`/api/w/${workspace.slug}/attachments/${id}/content`);
    const file = await owner.agent.get(link.body.url).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    });
    expect(file.status).toBe(200);
    expect(Buffer.compare(file.body as Buffer, PNG_BYTES)).toBe(0);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["content-disposition"]).toBe(
      `attachment; filename="R_sum_ final.png"; filename*=UTF-8''R%C3%A9sum%C3%A9%20final.png`,
    );
    expect(file.headers["x-content-type-options"]).toBe("nosniff");

    const audit = await prisma.auditLog.findMany({ where: { workspaceId: workspace.id, entityType: "attachment" } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "attachment.created", entityId: id, actorId: owner.id });
  });

  it("validates type, extension and size, and keeps viewers out", async () => {
    const { owner, workspace, url } = await setup();
    const ask = (body: object) => owner.agent.post(url).send(body);
    expect((await ask({ fileName: "run.exe", contentType: "application/x-msdownload", sizeBytes: 10 })).status).toBe(400);
    expect((await ask({ fileName: "page.html", contentType: "text/plain", sizeBytes: 10 })).status).toBe(400);
    expect((await ask({ fileName: "big.pdf", contentType: "application/pdf", sizeBytes: 10 * 1024 * 1024 + 1 })).status).toBe(
      400,
    );
    expect((await ask({ fileName: "empty.txt", contentType: "text/plain", sizeBytes: 0 })).status).toBe(400);
    expect((await ask({ fileName: "ok.pdf", contentType: "application/pdf", sizeBytes: 10 * 1024 * 1024 })).status).toBe(201);

    const viewer = await registerUser("Viewer");
    await addMember(owner, workspace.slug, viewer, "VIEWER");
    expect((await viewer.agent.post(url).send({ fileName: "a.txt", contentType: "text/plain", sizeBytes: 3 })).status).toBe(
      403,
    );
    expect((await viewer.agent.get(url)).status).toBe(200);
  });

  it("rejects bytes that do not match the declared size or type", async () => {
    const { owner, url } = await setup();
    const start = async (body: object) => (await owner.agent.post(url).send(body)).body;

    const tooBig = await start({ fileName: "a.txt", contentType: "text/plain", sizeBytes: 3 });
    const big = await owner.agent.put(tooBig.upload.url).set("Content-Type", "application/octet-stream").send(Buffer.from("abcdef"));
    expect(big.status).toBe(400);
    expect(big.body.error.code).toBe("SIZE_MISMATCH");

    const fake = await start({ fileName: "photo.png", contentType: "image/png", sizeBytes: 12 });
    const res = await owner.agent.put(fake.upload.url).set("Content-Type", "application/octet-stream").send(Buffer.from("not an image"));
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe("CONTENT_MISMATCH");
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: fake.attachment.id } });
    expect(row.status).toBe("PENDING");
    expect(fileOnDisk(row.storageKey)).toBe(false);
  });

  it("only the uploader can send the bytes of a pending upload", async () => {
    const { owner, workspace, url } = await setup();
    const admin = await registerUser("Admin");
    await addMember(owner, workspace.slug, admin, "ADMIN");
    const pending = (await owner.agent.post(url).send({ fileName: "a.txt", contentType: "text/plain", sizeBytes: 3 })).body;
    const res = await admin.agent.put(pending.upload.url).set("Content-Type", "application/octet-stream").send(Buffer.from("abc"));
    expect(res.status).toBe(404);
    expect((await admin.agent.get(`/api/w/${workspace.slug}/attachments/${pending.attachment.id}/download`)).status).toBe(404);
  });

  it("deletes per role and removes the stored file", async () => {
    const { owner, workspace, base, issue } = await setup();
    const member = await registerUser("Member");
    const other = await registerUser("Other");
    await addMember(owner, workspace.slug, member, "MEMBER");
    await addMember(owner, workspace.slug, other, "MEMBER");

    const mine = await uploadAttachment(member, workspace.slug, issue.id);
    const ownerFile = await uploadAttachment(owner, workspace.slug, issue.id);
    const keyOf = async (id: string) => (await prisma.attachment.findUniqueOrThrow({ where: { id } })).storageKey;
    const mineKey = await keyOf(mine.id);
    const ownerKey = await keyOf(ownerFile.id);
    expect(fileOnDisk(mineKey)).toBe(true);

    expect((await other.agent.delete(`${base}/attachments/${mine.id}`)).status).toBe(403);
    expect((await member.agent.delete(`${base}/attachments/${ownerFile.id}`)).status).toBe(403);
    expect((await member.agent.delete(`${base}/attachments/${mine.id}`)).status).toBe(204);
    expect(fileOnDisk(mineKey)).toBe(false);
    expect((await owner.agent.delete(`${base}/attachments/${ownerFile.id}`)).status).toBe(204);
    expect(fileOnDisk(ownerKey)).toBe(false);

    const actions = await prisma.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "attachment.deleted" },
      select: { actorId: true },
    });
    expect(actions.map((a) => a.actorId).sort()).toEqual([member.id, owner.id].sort());
  });

  it("removes stored files when their issue, project or workspace is deleted", async () => {
    const { owner, workspace, base, issue, project } = await setup();
    const onIssue = await uploadAttachment(owner, workspace.slug, issue.id);
    const other = await createIssue(owner, workspace.slug, project.id);
    const onProject = await uploadAttachment(owner, workspace.slug, other.id);
    const second = await createProject(owner, workspace.slug, "SEC");
    const third = await createIssue(owner, workspace.slug, second.id);
    const onWorkspace = await uploadAttachment(owner, workspace.slug, third.id);
    const keys = Object.fromEntries(
      (await prisma.attachment.findMany({ select: { id: true, storageKey: true } })).map((r) => [r.id, r.storageKey]),
    );

    await owner.agent.delete(`${base}/issues/${issue.id}`).expect(204);
    expect(fileOnDisk(keys[onIssue.id]!)).toBe(false);
    expect(fileOnDisk(keys[onProject.id]!)).toBe(true);

    await owner.agent.delete(`${base}/projects/${project.id}`).expect(204);
    expect(fileOnDisk(keys[onProject.id]!)).toBe(false);
    expect(fileOnDisk(keys[onWorkspace.id]!)).toBe(true);

    await owner.agent.delete(base).expect(204);
    expect(fileOnDisk(keys[onWorkspace.id]!)).toBe(false);
    expect(await prisma.attachment.count()).toBe(0);
  });
});

describe("stale upload sweep", () => {
  it("removes old unconfirmed uploads once, even when two replicas sweep at the same time", async () => {
    const { owner, workspace, url, issue } = await setup();
    const ready = await uploadAttachment(owner, workspace.slug, issue.id);
    const pending: string[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await owner.agent.post(url).send({ fileName: `p${i}.txt`, contentType: "text/plain", sizeBytes: 3 });
      pending.push(res.body.attachment.id);
    }
    const fresh = (await owner.agent.post(url).send({ fileName: "new.txt", contentType: "text/plain", sizeBytes: 3 })).body
      .attachment.id as string;
    await prisma.attachment.updateMany({
      where: { id: { in: pending } },
      data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });
    await prisma.attachment.update({
      where: { id: ready.id },
      data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });

    const [a, b] = await Promise.all([removeStaleAttachments(60 * 60 * 1000), removeStaleAttachments(60 * 60 * 1000)]);
    expect(a + b).toBe(pending.length);

    const left = await prisma.attachment.findMany({ select: { id: true }, orderBy: { id: "asc" } });
    expect(left.map((r) => r.id).sort()).toEqual([ready.id, fresh].sort());
  });

  it("a swept upload can no longer be confirmed", async () => {
    const { owner, base, url } = await setup();
    const res = await owner.agent.post(url).send({ fileName: "late.txt", contentType: "text/plain", sizeBytes: 3 });
    await prisma.attachment.update({
      where: { id: res.body.attachment.id },
      data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });
    await removeStaleAttachments(60 * 60 * 1000);
    expect((await owner.agent.post(`${base}/attachments/${res.body.attachment.id}/confirm`).send({})).status).toBe(404);
    const put = await owner.agent.put(res.body.upload.url).set("Content-Type", "application/octet-stream").send(Buffer.from("abc"));
    expect(put.status).toBe(404);
  });
});
