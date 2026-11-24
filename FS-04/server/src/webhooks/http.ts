import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import type { SafeTarget } from "./safe-target.js";

export interface WebhookResponse {
  status: number;
  durationMs: number;
}

/**
 * POSTs the body to a vetted target. The connection goes to `target.address` (the IP
 * checked by resolveSafeTarget) whatever DNS says now, while the Host header and TLS
 * name stay the URL's host. Redirects are never followed: the caller treats 3xx as a
 * failure. The whole exchange, connect included, is limited to `timeoutMs`.
 */
export function sendWebhookRequest(
  target: SafeTarget,
  options: { headers: Record<string, string>; body: string; timeoutMs: number },
): Promise<WebhookResponse> {
  const pinned: LookupFunction = (_hostname, lookupOptions, callback) => {
    if (lookupOptions.all) callback(null, [{ address: target.address, family: target.family }]);
    else callback(null, target.address, target.family);
  };
  const client = target.url.protocol === "https:" ? https : http;
  const started = performance.now();

  return new Promise((resolve, reject) => {
    const req = client.request(target.url, {
      method: "POST",
      headers: { ...options.headers, "Content-Length": Buffer.byteLength(options.body).toString() },
      lookup: pinned,
      // A fresh connection per delivery, so a pooled socket to another address is never reused.
      agent: false,
    });
    const timer = setTimeout(() => {
      req.destroy(new Error(`Timed out after ${options.timeoutMs} ms`));
    }, options.timeoutMs);

    req.on("response", (res) => {
      clearTimeout(timer);
      // Only the status matters; the response body is discarded.
      res.resume();
      res.on("error", () => undefined);
      req.destroy();
      resolve({ status: res.statusCode ?? 0, durationMs: Math.round(performance.now() - started) });
    });
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end(options.body);
  });
}
