// Creates FS-03/.env from .env.example with freshly generated local secrets.
// Refuses to overwrite an existing .env. Prints no secret values.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const target = path.join(root, ".env");
if (existsSync(target)) {
  console.log(".env already exists; leaving it unchanged.");
  process.exit(0);
}

const dbPassword = randomBytes(18).toString("hex");
const jwtSecret = randomBytes(48).toString("base64url");
const seedPassword = randomBytes(9).toString("base64url");

const content = readFileSync(path.join(root, ".env.example"), "utf8")
  .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${dbPassword}`)
  .replaceAll("fs03:change-me@", `fs03:${dbPassword}@`)
  .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${jwtSecret}`)
  .replace(/^SEED_USER_PASSWORD=.*$/m, `SEED_USER_PASSWORD=${seedPassword}`);

writeFileSync(target, content);
console.log("Created FS-03/.env with generated secrets.");
