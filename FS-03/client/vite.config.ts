import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // FS-04's client uses 5173, so both projects can run at once.
    port: 5174,
    strictPort: true,
    // Same-origin /api in development, mirroring the planned Vercel rewrite in production,
    // so the session cookie stays first-party and no CORS setup is needed.
    proxy: {
      "/api": { target: "http://localhost:4100" },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
