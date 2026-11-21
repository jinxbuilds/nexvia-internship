import { afterEach, describe, expect, it, vi } from "vitest";
import { apiUrl } from "../api/client";

describe("apiUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps API paths on the same origin when no base URL is configured", () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    expect(apiUrl("/api/courses")).toBe("/api/courses");
  });

  it("prefixes API paths with the configured origin, ignoring a trailing slash", () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.example.com/");
    expect(apiUrl("/api/lessons/1/video")).toBe("https://api.example.com/api/lessons/1/video");
  });

  it("leaves absolute URLs (e.g. presigned upload targets) unchanged", () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.example.com");
    expect(apiUrl("https://bucket.s3.amazonaws.com/key")).toBe("https://bucket.s3.amazonaws.com/key");
  });
});
