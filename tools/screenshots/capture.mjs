// Captures the README screenshots, read-only.
//
//   node capture.mjs [fs04|fs03|all] [--production]
//
// By default it targets the local dev servers (client on 5173 / 5174, API on 4000 / 4100) seeded
// with `npm run db:seed`. With --production it targets the deployed apps instead.
//
// It signs in through the real login form with the seeded demo accounts. The demo password is read
// from the project's git-ignored env file (SEED_USER_PASSWORD in FS-0x/.env locally, or
// FS-0x/.env.production.local with --production) and is only ever typed into the login form: it is
// never printed or written to a file. Only navigation happens: nothing is created, changed or
// deleted in the apps.
//
// Uses the Microsoft Edge that is already installed (no browser download).
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const VIEWPORT = { width: 1440, height: 900 };
const production = process.argv.includes("--production");
const envFile = production ? ".env.production.local" : ".env";
const URLS = {
  "FS-04": production ? "https://nexvia-fs04-jinx.vercel.app" : "http://localhost:5173",
  "FS-03": production ? "https://nexvia-fs03.vercel.app" : "http://localhost:5174",
};

async function readSeedPassword(project) {
  const file = path.join(repoRoot, project, envFile);
  const text = await readFile(file, "utf8");
  const line = text.split(/\r?\n/).find((l) => l.startsWith("SEED_USER_PASSWORD="));
  const value = line?.slice("SEED_USER_PASSWORD=".length).trim().replace(/^["']|["']$/g, "");
  if (!value) throw new Error(`SEED_USER_PASSWORD is not set in ${project}/${envFile}`);
  return value;
}

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(800);
}

async function shot(page, outDir, name) {
  await settle(page);
  const file = path.join(outDir, name);
  await page.screenshot({ path: file });
  console.log(`  saved ${path.relative(repoRoot, file)}`);
}

async function signIn(page, baseUrl, email, password) {
  await page.goto(`${baseUrl}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20000 });
  await settle(page);
}

async function withUser(browser, baseUrl, email, password, fn) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  try {
    await signIn(page, baseUrl, email, password);
    await fn(page);
  } finally {
    await context.close();
  }
}

async function captureFs04(browser) {
  const project = "FS-04";
  const baseUrl = URLS[project];
  const outDir = path.join(repoRoot, project, "screenshots");
  await mkdir(outDir, { recursive: true });
  const password = await readSeedPassword(project);
  console.log(project);

  // acme-demo OWNER.
  await withUser(browser, baseUrl, "vivienne.yundt.0@demo.test", password, async (page) => {
    const ws = `${baseUrl}/w/acme-demo`;
    await page.goto(ws);
    await shot(page, outDir, "fs04-01-projects.png");
    const hrefs = await page.locator('a[href*="/p/"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")));
    const projectBase = hrefs.map((h) => (h && h.includes("/w/acme-demo/p/") ? h.split("/").slice(0, 5).join("/") : null)).find(Boolean);
    if (!projectBase) throw new Error("No project link found on the acme-demo projects page");
    await page.goto(`${baseUrl}${projectBase}/board`);
    await shot(page, outDir, "fs04-02-board.png");
    await page.goto(`${baseUrl}${projectBase}/backlog`);
    await shot(page, outDir, "fs04-03-backlog.png");
    await page.goto(`${baseUrl}${projectBase}/settings/workflow`);
    await shot(page, outDir, "fs04-04-workflow.png");
    await page.goto(`${ws}/settings/webhooks`);
    await shot(page, outDir, "fs04-05-webhooks.png");
    await page.goto(`${ws}/settings/billing`);
    await shot(page, outDir, "fs04-06-billing.png");
    await page.goto(`${ws}/audit`);
    await shot(page, outDir, "fs04-07-audit.png");
  });
}

async function captureFs03(browser) {
  const project = "FS-03";
  const baseUrl = URLS[project];
  const outDir = path.join(repoRoot, project, "screenshots");
  await mkdir(outDir, { recursive: true });
  const password = await readSeedPassword(project);
  console.log(project);

  // Public pages: the catalog and a course page.
  const anon = await browser.newContext({ viewport: VIEWPORT });
  const pub = await anon.newPage();
  await pub.goto(baseUrl);
  await shot(pub, outDir, "fs03-01-catalog.png");
  const courseHref = await pub.locator('a[href^="/courses/"]').first().getAttribute("href");
  if (!courseHref) throw new Error("No course link found in the catalog");
  await pub.goto(`${baseUrl}${courseHref}`);
  await shot(pub, outDir, "fs03-02-course.png");
  await anon.close();

  // A seeded student, with enrollments and progress.
  await withUser(browser, baseUrl, "ali.nolan.10@demo.test", password, async (page) => {
    await page.goto(`${baseUrl}/my-learning`);
    const learnHref = await page.locator('a[href^="/learn/"]').first().getAttribute("href");
    if (!learnHref) throw new Error("The student has no course to open in the player");
    await page.goto(`${baseUrl}${learnHref}`);
    await shot(page, outDir, "fs03-03-player.png");
  });

  // A seeded instructor: the course builder and the earnings page.
  await withUser(browser, baseUrl, "lavern.hyatt.1@demo.test", password, async (page) => {
    await page.goto(`${baseUrl}/teach`);
    const builderHref = await page.locator('a[href^="/teach/courses/"]').first().getAttribute("href");
    if (!builderHref) throw new Error("The instructor has no course to open in the builder");
    await page.goto(`${baseUrl}${builderHref}`);
    await shot(page, outDir, "fs03-04-builder.png");
    await page.goto(`${baseUrl}/teach/revenue`);
    await shot(page, outDir, "fs03-05-earnings.png");
  });

  // The seeded admin: course management, platform revenue and payouts.
  await withUser(browser, baseUrl, "admin@demo.test", password, async (page) => {
    await page.goto(`${baseUrl}/admin/courses`);
    await shot(page, outDir, "fs03-06-admin-courses.png");
    await page.goto(`${baseUrl}/admin/revenue`);
    await shot(page, outDir, "fs03-07-platform-revenue.png");
    await page.goto(`${baseUrl}/admin/payouts`);
    await shot(page, outDir, "fs03-08-payouts.png");
  });
}

const which = (process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "all").toLowerCase();
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  if (which === "all" || which === "fs04") await captureFs04(browser);
  if (which === "all" || which === "fs03") await captureFs03(browser);
} finally {
  await browser.close();
}
