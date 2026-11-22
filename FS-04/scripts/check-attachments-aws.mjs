// End-to-end check of FS-04 attachments with the S3 driver, against a running API.
//   node scripts/check-attachments-aws.mjs <api origin> <bucket> [aws profile]
//   e.g. node scripts/check-attachments-aws.mjs http://localhost:4000 nexvia-fs04-attachments-048d03 nexvia
// It registers two throwaway users/workspaces, uploads, confirms, downloads, checks anonymous
// and cross-tenant access, deletes, then removes both workspaces. The final HeadObject uses the
// given AWS CLI profile (an admin profile, because the app user cannot read missing keys).
// Prints only statuses, hosts and key layout; never credentials or full presigned URLs.
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const [API = "http://localhost:4000", BUCKET, PROFILE = "nexvia"] = process.argv.slice(2);
if (!BUCKET) {
  console.error("usage: node scripts/check-attachments-aws.mjs <api origin> <bucket> [aws profile]");
  process.exit(2);
}
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

function client() {
  let cookie = "";
  return async (path, { method = "GET", body } = {}) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    const set = res.headers.getSetCookie?.() ?? [];
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
}

async function tenant(name) {
  const call = client();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const reg = await call("/api/auth/register", {
    method: "POST",
    body: { email: `aws-check.${name}.${stamp}@example.test`, name: `AWS check ${name}`, password: randomUUID() },
  });
  if (reg.status !== 201) throw new Error(`register ${reg.status}`);
  const ws = (await call("/api/workspaces", { method: "POST", body: { name: `AWS ${name}`, slug: `aws-${name}-${stamp}` } })).json;
  const project = (await call(`/api/w/${ws.slug}/projects`, { method: "POST", body: { key: name.toUpperCase().slice(0, 4), name } })).json;
  const issue = (await call(`/api/w/${ws.slug}/projects/${project.id}/issues`, { method: "POST", body: { title: "AWS check" } })).json;
  return { call, ws, issue, base: `/api/w/${ws.slug}` };
}

const a = await tenant("alpha");
const b = await tenant("beta");

// 1. Request an upload and PUT the bytes to the presigned URL (as the browser does).
const bytes = Buffer.concat([Buffer.from("%PDF-1.7\n% FS-04 AWS check\n"), Buffer.alloc(1000, 0x20)]);
const req = await a.call(`${a.base}/issues/${a.issue.id}/attachments`, {
  method: "POST",
  body: { fileName: "AWS check é.pdf", contentType: "application/pdf", sizeBytes: bytes.length },
});
const putUrl = new URL(req.json.upload.url);
const key = decodeURIComponent(putUrl.pathname.slice(1));
check("upload request 201", req.status === 201);
check("presigned PUT goes to the bucket in ap-southeast-2", putUrl.host === `${BUCKET}.s3.ap-southeast-2.amazonaws.com`, putUrl.host);
check(
  "key is tenant-scoped",
  key === `workspaces/${a.ws.id}/issues/${a.issue.id}/${req.json.attachment.id}/AWS_check_e.pdf`,
  key.replace(/[0-9a-f-]{36}/g, "<id>"),
);
check("size and type are signed", putUrl.searchParams.get("X-Amz-SignedHeaders") === "content-length;content-type;host");

const wrongType = await fetch(putUrl, { method: "PUT", headers: { "Content-Type": "text/plain" }, body: bytes });
check("S3 rejects a PUT with a different Content-Type", wrongType.status === 403, String(wrongType.status));
const wrongSize = await fetch(putUrl, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: bytes.subarray(1) });
check("S3 rejects a PUT with a different size", wrongSize.status === 403, String(wrongSize.status));
const put = await fetch(putUrl, { method: "PUT", headers: { "Content-Type": "application/pdf" }, body: bytes });
check("S3 accepts the signed PUT", put.status === 200, String(put.status));

// 2. Confirm.
const confirmed = await a.call(`${a.base}/attachments/${req.json.attachment.id}/confirm`, { method: "POST", body: {} });
check("confirm marks it READY", confirmed.status === 200 && confirmed.json.status === "READY", String(confirmed.status));

// 3. Download through a presigned GET.
const link = await a.call(`${a.base}/attachments/${req.json.attachment.id}/download`);
const getUrl = new URL(link.json.url);
const file = await fetch(getUrl);
const body = Buffer.from(await file.arrayBuffer());
check("download link issued", link.status === 200 && getUrl.host.endsWith("amazonaws.com"));
check("download link expires in 60 s", getUrl.searchParams.get("X-Amz-Expires") === "60");
check("downloaded bytes match", file.status === 200 && body.equals(bytes), `${file.status}, ${body.length} bytes`);
check(
  "Content-Disposition: attachment",
  (file.headers.get("content-disposition") ?? "").startsWith('attachment; filename="AWS check _.pdf"; filename*=UTF-8\'\'AWS%20check%20%C3%A9.pdf'),
  file.headers.get("content-disposition"),
);
check("Content-Type from the record", file.headers.get("content-type") === "application/pdf");
check("stored with SSE-S3", file.headers.get("x-amz-server-side-encryption") === "AES256");

// 4. Anonymous access to the object is refused.
const anon = await fetch(`https://${BUCKET}.s3.ap-southeast-2.amazonaws.com/${encodeURI(key)}`);
check("anonymous GET of the object returns 403", anon.status === 403, String(anon.status));
const anonList = await fetch(`https://${BUCKET}.s3.ap-southeast-2.amazonaws.com/`);
check("anonymous bucket listing returns 403", anonList.status === 403, String(anonList.status));
const plainHttp = await fetch(`http://${BUCKET}.s3.ap-southeast-2.amazonaws.com/${encodeURI(key)}`);
check("plain-HTTP access is refused", plainHttp.status === 403, String(plainHttp.status));

// 5. Cross-tenant requests get 404 and no URL.
for (const [name, res] of [
  ["B asks for A's attachment under B's workspace", await b.call(`${b.base}/attachments/${req.json.attachment.id}/download`)],
  ["B asks for A's attachment under A's workspace", await b.call(`${a.base}/attachments/${req.json.attachment.id}/download`)],
  ["B lists A's issue attachments", await b.call(`${b.base}/issues/${a.issue.id}/attachments`)],
  ["B deletes A's attachment", await b.call(`${b.base}/attachments/${req.json.attachment.id}`, { method: "DELETE" })],
]) {
  check(`${name}: 404, no URL`, res.status === 404 && !res.text.includes("amazonaws.com"), String(res.status));
}

// 6. Deleting the attachment deletes the object.
const del = await a.call(`${a.base}/attachments/${req.json.attachment.id}`, { method: "DELETE" });
check("delete 204", del.status === 204);
let gone = false;
try {
  execFileSync("aws", ["s3api", "head-object", "--bucket", BUCKET, "--key", key, "--profile", PROFILE], { stdio: "pipe" });
} catch (err) {
  gone = String(err.stderr).includes("404") || String(err.stderr).includes("Not Found");
}
check("object removed from S3 (HeadObject 404 with the admin profile)", gone);

// Clean up the two check workspaces (and their data).
await a.call(a.base, { method: "DELETE" });
await b.call(b.base, { method: "DELETE" });

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
