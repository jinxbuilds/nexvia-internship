import path from "node:path";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Prisma 7 does not load .env automatically. The env file lives one level up (FS-03/.env)
// so docker compose and the server share it. Variables already set in the shell win.
config({ path: path.resolve(import.meta.dirname, "../.env"), quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // Read without env(): env() throws when the variable is missing, which breaks
  // `prisma generate` (the postinstall step) on a clean `npm ci` in Docker or CI.
  // Commands that talk to the database still fail clearly when it is unset.
  datasource: {
    url: process.env.DATABASE_URL,
  },
});
