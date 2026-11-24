import { createHmac } from "node:crypto";

/**
 * The X-Signature header value: "sha256=" + hex HMAC-SHA256 of `${timestamp}.${body}`,
 * keyed with the endpoint's secret. Receivers recompute it over the raw request body and
 * the X-Timestamp header, compare in constant time, and reject old timestamps.
 */
export function signPayload(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}
