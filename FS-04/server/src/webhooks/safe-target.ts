import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { env, isProduction } from "../config/env.js";

/**
 * SSRF guard for webhook URLs. A webhook makes this server send requests to an address
 * chosen by a workspace admin, so every address the host resolves to must be public:
 * private networks, loopback, link-local (including the 169.254.169.254 metadata
 * service), the Azure platform endpoint and reserved ranges are refused. The check runs
 * when an endpoint is saved and again before every delivery, and the delivery then
 * connects to the vetted IP (see http.ts), so DNS cannot change the answer in between.
 */

const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["168.63.129.16", 32], // Azure platform endpoint (wire server, DNS, health probes)
  ["169.254.0.0", 16], // link-local, includes the cloud metadata service
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation (TEST-NET-1)
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation (TEST-NET-2)
  ["203.0.113.0", 24], // documentation (TEST-NET-3)
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, includes broadcast
];

const BLOCKED_V6: [string, number][] = [
  ["::", 96], // unspecified, loopback (::1) and IPv4-compatible
  ["::ffff:0:0", 96], // IPv4-mapped: would reach the embedded IPv4 address
  ["64:ff9b::", 96], // NAT64: would reach the embedded IPv4 address
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["fc00::", 7], // unique local (private)
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
];

// One list per address family: a BlockList also matches IPv4 addresses against IPv6
// rules (::/96 would then cover every IPv4 address), so the families are kept apart.
function blockList(rules: [string, number][], type: "ipv4" | "ipv6") {
  const list = new BlockList();
  for (const [net, prefix] of rules) list.addSubnet(net, prefix, type);
  return list;
}
const blocked = { ipv4: blockList(BLOCKED_V4, "ipv4"), ipv6: blockList(BLOCKED_V6, "ipv6") };
const loopback = { ipv4: blockList([["127.0.0.0", 8]], "ipv4"), ipv6: blockList([["::1", 128]], "ipv6") };

export class UnsafeTargetError extends Error {}

export interface GuardOptions {
  /** Test-suite escape hatch for a receiver on 127.0.0.1 (never enabled in production). */
  allowLoopback?: boolean;
}

export function isBlockedAddress(address: string, options: GuardOptions = {}): boolean {
  const version = isIP(address);
  if (version === 0) return true;
  const type = version === 4 ? "ipv4" : "ipv6";
  if ((options.allowLoopback ?? env.WEBHOOK_ALLOW_LOOPBACK_TARGETS) && loopback[type].check(address, type)) return false;
  return blocked[type].check(address, type);
}

/** Checks the URL's form: HTTPS in production, no credentials. Throws UnsafeTargetError. */
export function checkWebhookUrl(raw: string, options: { production?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeTargetError("The URL is not valid");
  }
  const production = options.production ?? isProduction;
  const allowed = production ? ["https:"] : ["https:", "http:"];
  if (!allowed.includes(url.protocol)) throw new UnsafeTargetError("The URL must use HTTPS");
  if (url.username || url.password) throw new UnsafeTargetError("The URL must not contain credentials");
  if (!url.hostname) throw new UnsafeTargetError("The URL has no host");
  return url;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type LookupFn = (hostname: string) => Promise<ResolvedAddress[]>;

const defaultLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

export interface SafeTarget {
  url: URL;
  address: string;
  family: 4 | 6;
}

/**
 * Resolves the URL's host and refuses it if any address is not public (a host with one
 * public and one private address could otherwise be steered to the private one).
 */
export async function resolveSafeTarget(
  url: URL,
  options: GuardOptions & { lookup?: LookupFn } = {},
): Promise<SafeTarget> {
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  let addresses: ResolvedAddress[];
  if (isIP(host)) {
    addresses = [{ address: host, family: isIP(host) }];
  } else {
    try {
      addresses = await (options.lookup ?? defaultLookup)(host);
    } catch {
      throw new UnsafeTargetError(`The host ${host} could not be resolved`);
    }
  }
  if (addresses.length === 0) throw new UnsafeTargetError(`The host ${host} could not be resolved`);
  const bad = addresses.find((a) => isBlockedAddress(a.address, options));
  if (bad) throw new UnsafeTargetError(`The host resolves to a non-public address (${bad.address})`);
  const first = addresses[0]!;
  return { url, address: first.address, family: isIP(first.address) === 6 ? 6 : 4 };
}
