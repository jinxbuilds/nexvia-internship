import { describe, expect, it } from "vitest";
import { withSignature } from "../player/hls-signing";
import { choosePlayback } from "../player/playback-mode";

const CDN = "https://d123.cloudfront.net";
const FOLDER = "/videos/lesson-1/asset-1";
const QUERY = "Policy=eyJTdGF0ZW1lbnQiOltdfQ__&Signature=abc~def-ghi&Key-Pair-Id=K3EXAMPLE";
const MASTER = `${CDN}${FOLDER}/hls/master.m3u8?${QUERY}`;

const params = (url: string) => Object.fromEntries(new URL(url).searchParams);

describe("withSignature (HLS request signing)", () => {
  it("copies the master's signature onto variant playlists and segments of the same asset", () => {
    for (const path of ["/hls/360p/index.m3u8", "/hls/720p/seg_004.ts", "/hls/master.m3u8", "/original.mp4"]) {
      const signed = withSignature(`${CDN}${FOLDER}${path}`, MASTER);
      expect(new URL(signed).pathname).toBe(`${FOLDER}${path}`);
      expect(params(signed)).toEqual({ Policy: "eyJTdGF0ZW1lbnQiOltdfQ__", Signature: "abc~def-ghi", "Key-Pair-Id": "K3EXAMPLE" });
    }
  });

  it("signs URLs that hls.js resolved from relative playlist entries (the query was dropped)", () => {
    const resolved = new URL("720p/index.m3u8", MASTER).toString();
    expect(resolved).not.toContain("Signature");
    expect(params(withSignature(resolved, MASTER)).Signature).toBe("abc~def-ghi");
    const segment = new URL("seg_000.ts", withSignature(resolved, MASTER)).toString();
    expect(params(withSignature(segment, MASTER))["Key-Pair-Id"]).toBe("K3EXAMPLE");
  });

  it("never sends the signature to another host or another asset", () => {
    for (const url of [
      "https://evil.example/videos/lesson-1/asset-1/hls/master.m3u8",
      `${CDN}/videos/lesson-1/asset-2/hls/master.m3u8`,
      `${CDN}/videos/lesson-2/asset-1/hls/360p/seg_000.ts`,
      `${CDN}${FOLDER}/hls/../../asset-2/hls/master.m3u8`,
    ]) {
      expect(withSignature(url, MASTER), url).not.toContain("Signature=");
    }
  });

  it("does not duplicate parameters, and a renewed signature replaces the old one", () => {
    const once = withSignature(`${CDN}${FOLDER}/hls/360p/index.m3u8`, MASTER);
    expect(withSignature(once, MASTER)).toBe(once);
    const renewed = MASTER.replace("abc~def-ghi", "NEW-SIG");
    const resigned = withSignature(once, renewed);
    expect(new URL(resigned).searchParams.getAll("Signature")).toEqual(["NEW-SIG"]);
  });

  it("leaves local-storage URLs (no signature, served by the API) unchanged", () => {
    const local = "/api/lessons/lesson-1/hls/master.m3u8";
    const segment = "http://localhost:3000/api/lessons/lesson-1/hls/360p/seg_000.ts";
    expect(withSignature(segment, local)).toBe(segment);
  });
});

describe("choosePlayback", () => {
  const ready = { hlsUrl: MASTER, streamUrl: `${CDN}${FOLDER}/original.mp4?${QUERY}` };

  it("uses HLS when it is ready and the browser has Media Source Extensions", () => {
    expect(choosePlayback(ready, true)).toBe("hls");
  });

  it("falls back to the original MP4 without MSE, or while HLS is not ready", () => {
    expect(choosePlayback(ready, false)).toBe("mp4");
    expect(choosePlayback({ hlsUrl: null, streamUrl: ready.streamUrl }, true)).toBe("mp4");
  });

  it("has nothing to play before an upload", () => {
    expect(choosePlayback({ hlsUrl: null, streamUrl: null }, true)).toBe("none");
  });
});
