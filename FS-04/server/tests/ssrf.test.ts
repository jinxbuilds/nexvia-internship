import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { sendWebhookRequest } from "../src/webhooks/http.js";
import {
  checkWebhookUrl,
  isBlockedAddress,
  resolveSafeTarget,
  UnsafeTargetError,
  type LookupFn,
} from "../src/webhooks/safe-target.js";

const strict = { allowLoopback: false };
const resolvesTo =
  (...addresses: string[]): LookupFn =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

describe("SSRF blocklist", () => {
  it.each([
    "0.0.0.0",
    "10.0.0.5",
    "100.64.0.1",
    "127.0.0.1",
    "127.10.20.30",
    "168.63.129.16",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.5",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "64:ff9b::a00:1",
    "64:ff9b::a83f:8110",
    "2001:db8::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isBlockedAddress(address, strict)).toBe(true);
  });

  it.each(["1.1.1.1", "8.8.8.8", "93.184.216.34", "168.63.129.15", "168.63.129.17", "172.32.0.1", "2606:4700:4700::1111"])(
    "allows public %s",
    (address) => {
      expect(isBlockedAddress(address, strict)).toBe(false);
    },
  );

  it("lets the test-only loopback switch through loopback and nothing else", () => {
    const opts = { allowLoopback: true };
    expect(isBlockedAddress("127.0.0.1", opts)).toBe(false);
    expect(isBlockedAddress("::1", opts)).toBe(false);
    for (const address of ["10.0.0.1", "169.254.169.254", "168.63.129.16", "::ffff:127.0.0.1", "64:ff9b::7f00:1"]) {
      expect(isBlockedAddress(address, opts), address).toBe(true);
    }
  });
});

describe("resolving webhook hosts", () => {
  const url = new URL("https://hooks.example.com/in");

  it("refuses a host whose DNS answer is a private address", async () => {
    await expect(resolveSafeTarget(url, { ...strict, lookup: resolvesTo("10.0.0.5") })).rejects.toThrow(
      "non-public address (10.0.0.5)",
    );
  });

  it("refuses a host that resolves to the Azure platform endpoint", async () => {
    await expect(resolveSafeTarget(url, { ...strict, lookup: resolvesTo("168.63.129.16") })).rejects.toBeInstanceOf(
      UnsafeTargetError,
    );
  });

  it("refuses a host with any private address among public ones", async () => {
    await expect(
      resolveSafeTarget(url, { ...strict, lookup: resolvesTo("93.184.216.34", "fd00::7") }),
    ).rejects.toThrow("non-public address (fd00::7)");
  });

  it("refuses a host that does not resolve", async () => {
    const failing: LookupFn = async () => {
      throw new Error("ENOTFOUND");
    };
    await expect(resolveSafeTarget(url, { ...strict, lookup: failing })).rejects.toThrow("could not be resolved");
    await expect(resolveSafeTarget(url, { ...strict, lookup: resolvesTo() })).rejects.toThrow("could not be resolved");
  });

  it("returns the vetted address to connect to", async () => {
    const target = await resolveSafeTarget(url, { ...strict, lookup: resolvesTo("93.184.216.34") });
    expect(target).toMatchObject({ address: "93.184.216.34", family: 4 });
  });

  it("checks literal IPs without DNS, including encoded forms", async () => {
    const noDns: LookupFn = async () => {
      throw new Error("DNS must not be used");
    };
    for (const raw of ["https://169.254.169.254/", "https://168.63.129.16/", "https://[::1]/", "https://0x7f.1/", "https://2130706433/"]) {
      await expect(resolveSafeTarget(new URL(raw), { ...strict, lookup: noDns }), raw).rejects.toThrow("non-public");
    }
  });
});

describe("webhook URL rules", () => {
  it("requires HTTPS in production", () => {
    expect(() => checkWebhookUrl("http://hooks.example.com/", { production: true })).toThrow("must use HTTPS");
    expect(checkWebhookUrl("https://hooks.example.com/", { production: true }).hostname).toBe("hooks.example.com");
    expect(checkWebhookUrl("http://hooks.example.com/", { production: false }).protocol).toBe("http:");
  });

  it("rejects credentials, other schemes and invalid URLs", () => {
    expect(() => checkWebhookUrl("https://user:pw@hooks.example.com/")).toThrow("credentials");
    expect(() => checkWebhookUrl("file:///etc/passwd")).toThrow("HTTPS");
    expect(() => checkWebhookUrl("not a url")).toThrow("not valid");
  });
});

describe("sending to a vetted address", () => {
  const servers: http.Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => {
        s.closeAllConnections();
        s.close(resolve);
      })));
  });

  async function listen(handler: http.RequestListener) {
    const server = http.createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    return (server.address() as AddressInfo).port;
  }

  it("connects to the pinned IP, not to whatever the host name resolves to now", async () => {
    let host = "";
    const port = await listen((req, res) => {
      host = req.headers.host ?? "";
      res.writeHead(200).end();
    });
    // ".invalid" never resolves, so reaching the server proves DNS was not consulted.
    const target = { url: new URL(`http://receiver.invalid:${port}/in`), address: "127.0.0.1", family: 4 as const };
    const res = await sendWebhookRequest(target, { headers: {}, body: "{}", timeoutMs: 2000 });
    expect(res.status).toBe(200);
    expect(host).toBe(`receiver.invalid:${port}`);
  });

  it("reports a redirect without following it", async () => {
    const paths: string[] = [];
    const port = await listen((req, res) => {
      paths.push(req.url ?? "");
      res.writeHead(301, { Location: "/elsewhere" }).end();
    });
    const target = { url: new URL(`http://127.0.0.1:${port}/in`), address: "127.0.0.1", family: 4 as const };
    expect((await sendWebhookRequest(target, { headers: {}, body: "{}", timeoutMs: 2000 })).status).toBe(301);
    expect(paths).toEqual(["/in"]);
  });

  it("gives up after the timeout", async () => {
    const port = await listen(() => {
      // Never responds.
    });
    const target = { url: new URL(`http://127.0.0.1:${port}/in`), address: "127.0.0.1", family: 4 as const };
    await expect(sendWebhookRequest(target, { headers: {}, body: "{}", timeoutMs: 150 })).rejects.toThrow(
      "Timed out after 150 ms",
    );
  });
});
