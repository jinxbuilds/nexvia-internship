# FS-03 — Development Log

Learning Management System with Live Classes. Deadline: 30 November 2026.

Status labels: **Completed and tested** · **Implemented, not tested** · **Partially implemented** · **Planned**

---

## Feature status

### P0 — end-to-end demo works

| Feature | Status | Notes |
|---|---|---|
| Scaffold, docker compose (Postgres 16, Redis 7), `.env.example` | Completed and tested | Host ports 5434 / 6381, API on 4100 (FS-04 uses 5433 / 6380 / 4000). Init script creates `fs03_dev` and `fs03_test`. `node scripts/make-env.mjs` creates a local `.env` with generated secrets. Redis is not used by P0 code yet. |
| Express 5 + TS strict + Prisma 7.10.1 (adapter-pg, `prisma.config.ts`) | Completed and tested | Same pinned versions as FS-04; no code shared with FS-04. |
| Schema and initial migration | Completed and tested | User, Course, Section, Lesson, VideoAsset, Enrollment, LessonProgress, Quiz, Question, Option, QuizAttempt. Positions unique per parent. |
| Auth: register (student / instructor), login, logout, me, session | Completed and tested | argon2id, HS256 JWT in an httpOnly SameSite=Lax cookie (`fs03_session`, Secure in production), rate limit on register/login. `role: ADMIN` is rejected at registration; admins come from the seed only. Role is re-read from the database on each request. |
| Role middleware | Completed and tested | `requireRole(...)` in `src/middleware/auth.ts`; ownership checks in `src/lib/course-access.ts`. |
| Instructor: courses CRUD, sections and lessons CRUD, reordering | Completed and tested | `/api/instructor/...`. Another instructor's course, section or lesson → 404. Reorder endpoints take the full ordered id list and reject anything that is not exactly the current set. Lesson type is fixed at creation. Delete allowed for DRAFT / REJECTED courses without enrollments. |
| Submit for review with readiness check | Completed and tested | 422 `COURSE_INCOMPLETE` lists blockers (empty course or section, video lesson without upload, quiz without questions, empty text lesson). Course content is locked (409) while PENDING_REVIEW. |
| Admin review: queue, full course view, approve, reject with reason | Completed and tested | `/api/admin/courses...`. Conditional status updates, so concurrent decisions cannot both succeed. Rejected courses are editable and can be resubmitted. |
| Public catalog: search, filters, sort, pagination, categories, course page | Completed and tested | `/api/courses`. Published only. Course page shows the outline (titles, types, durations) but no lesson content. |
| Free enrollment | Completed and tested | Students only. Paid course → 402 `PAYMENT_REQUIRED` (no fake enrollment); Stripe arrives in P1. Re-enrolling is idempotent. |
| Lesson access control | Completed and tested | Enrolled student, the course's instructor or an admin. Not enrolled → 403 `NOT_ENROLLED`; unpublished course → 404. Progress/attempts only for enrolled students. |
| Video upload behind `StorageService` (local-disk driver) | Completed and tested | Two steps, matching the planned presigned-S3 flow: `POST /api/instructor/lessons/:id/video` → `PUT` raw bytes to the returned URL. Declared type must be MP4/WebM and match the file's magic bytes; size must match the declaration and `MAX_VIDEO_BYTES`. Files under git-ignored `server/uploads/`. Status becomes **UPLOADED** (original file, not HLS). |
| Video playback with HTTP Range | Completed and tested | `GET /api/lessons/:id/video`: 200 / 206 / 416, `Accept-Ranges`, `Content-Range`. Same access rules as lessons. Real-browser playback of a real MP4 not yet checked manually (tests use synthetic MP4 headers). |
| Quizzes: builder, student view, server-side grading | Completed and tested | Whole quiz saved at once (`PUT /api/instructor/lessons/:id/quiz`) with structure validation per question type. Student view selects only `id/text/position` for options. Attempt response: score, correct count, total, passed (no per-question breakdown). MULTIPLE is all-or-nothing; score rounds down. |
| Test proving answers never leak | Completed and tested | `tests/quiz-leak.test.ts` scans every student-facing response. Verified it fails when `isCorrect` is deliberately added to the student select. |
| Progress: complete lesson, video position, course % | Completed and tested | A passing attempt completes its quiz lesson (same transaction); quiz lessons cannot be completed directly. Completion is idempotent. |
| Vitest + Supertest suites | Completed and tested | 64 tests in 9 files, real Postgres (`fs03_test`), uploads in a temp folder. |
| Faker seed | Completed and tested | 1 admin, 2 instructors, 8 students; 4 published (1 paid), 1 pending, 1 rejected, 1 draft course; enrollments in free courses with progress and quiz attempts. Built through the real services. Optional `SEED_VIDEO_PATH` attaches a local video via the real upload service. Run manually against `fs03_dev`. |
| Seed: unreferenced upload cleanup | Completed and tested | After seeding, files in `server/uploads/` that no `VideoAsset` references are deleted (recent `*.part` uploads kept); the seed logs `Uploads: removed N unreferenced file(s) (X MB), kept M …`. Files of non-demo courses are kept. `tests/orphans.test.ts`; also checked by planting two leftovers and re-seeding (both removed). |
| Enrollments: `resumeLessonId` | Completed and tested | Last touched unfinished lesson, else first unfinished in course order, else first lesson. Drives "Continue where you left off". |
| Frontend: Vite + React + TS strict, Tailwind, React Router, TanStack Query, RHF + Zod | Completed and tested | `FS-03/client`, dev server on 5174, `/api` proxied to 4100. Real API only (MSW is used in tests only). |
| Frontend: auth, session restore, role navigation and guards | Completed and tested | Login returns to `?next=` (same-site paths only). |
| Frontend: catalog (search, category, level, price, sort, paging) and course page | Completed and tested | Filters in the URL. Enroll button: guest → log in, student → enroll / go to course, paid → disabled "available in a later release" (no purchase call), owner → edit link. |
| Frontend: student dashboard and course player | Completed and tested | Sidebar ticks and progress; video from `/api/lessons/:id/video` with resume and saves every 10 s / pause / seek / tab hidden / leave; sanitised Markdown (react-markdown + rehype-sanitize); quiz shows score and pass/fail only; mark complete. Instructors/admins get a preview without progress. |
| Frontend: instructor course builder | Completed and tested | Course form, sections and lessons with dnd-kit reorder (mouse and keyboard, optimistic with rollback), XHR video upload with progress (duration read from the file), quiz builder for all three types, submit with blocker list, rejection reason banner, locked while in review. |
| Frontend: admin review | Completed and tested | Queue, read-only course with quiz answers, approve, reject with a reason (≥ 10 chars). |
| Client tests (Vitest + RTL + MSW) | Completed and tested | 30 tests: auth flow, enroll states, quiz submit, video resume (hook timing + API), upload progress. |
| Manual check, all roles, real video | Completed and tested | Big Buck Bunny 60 s 720p clip: seeded and uploaded through the builder; plays, seeks (206), resumes at the saved position. |

### P1 — remaining brief milestones

| Feature | Status |
|---|---|
| S3 storage driver (presigned PUT) + CloudFront delivery | Planned |
| BullMQ `transcode` job: FFmpeg → HLS 360p/720p, VideoAsset PROCESSING → READY / FAILED, hls.js playback | Planned |
| Stripe Checkout (test mode) → webhook creates Payment + Enrollment idempotently; platform fee / instructor share | Planned |
| Certificates (pdf-lib job on 100 % completion) + public `/verify/:code` | Planned |
| Live classes: LiveKit tokens per role, LiveSession, chat (ChatMessage) | Planned |
| Revenue dashboard (Chart.js) from real aggregations | Planned |
| Production API image (multi-stage, non-root, healthcheck, `prisma migrate deploy` on start, FFmpeg installed for the transcoding worker) + `docker-compose.prod.yml` | Completed and tested |
| Client production config: `VITE_API_BASE_URL`, `vercel.json` (`/api/*` rewrite + SPA fallback) | Partially implemented (backend host in `vercel.json` is a placeholder until the API is deployed) |
| GitHub Actions (test + deploy) | Planned |
| FS-03 README (setup, architecture, deviations), OpenAPI, diagrams | Planned |

### P2 — extras if time remains

| Feature | Status |
|---|---|
| Moving lessons between sections | Planned |
| Free preview lessons | Planned |
| Course thumbnails | Planned |

---

## Decisions and deviations (to be copied into FS-03/README.md)

- **Extra VideoAsset status `AWAITING_UPLOAD`.** The brief lists UPLOADED / PROCESSING / READY / FAILED. The upload is two-step (register, then send bytes) so the P1 presigned-S3 flow fits without API changes; that needs a state for "registered, no file yet".
- **Course status `REJECTED`** added to DRAFT → PENDING_REVIEW → PUBLISHED, with a required reason.
- **Published courses stay editable** by their instructor without re-review (so a typo fix doesn't unpublish a course). Only PENDING_REVIEW locks content.
- **Enrollment is for students only.** Instructors and admins preview lessons through their role, not by enrolling, and do not record progress.
- **Quiz saves replace all questions.** Earlier attempts keep the score they were graded with.
- **Attempt results** show score and pass/fail only, so retries cannot reveal which options are correct.
- **Course percentage** = completed lessons / all lessons, rounded down (100 % only when everything is complete).

## Known limitations (P0)

- **Video files live on the container's disk until the S3 + CloudFront driver (next session); uploads are lost on restart; replicas are capped at 1.** Each replica has its own disk, so `ca-fs03-api` runs with max 1 replica; go back to max 2 once videos move to S3. The production seed therefore ran without `SEED_VIDEO_PATH`: seeded courses have text and quiz lessons only, and no video rows point at missing files. In the local prod compose stack uploads are kept in the `uploads` named volume.
- **`npm audit`:** 3 high-severity findings, one chain: `prisma` CLI → `@prisma/config` → `effect` (ReDoS in `Schema.TemplateLiteral`). `prisma` is a production dependency because the image runs `prisma migrate deploy` on start, so the package ships in the runtime image. The API process never loads it; only the migrate step does, and only on our own config and schema. `audit fix --force` would downgrade to Prisma 6, so it was not applied. Re-check on the next Prisma 7 patch release.
- **Runtime image size (974 MB):** about 250 MB is the Prisma CLI and its dependencies (needed for migrate-on-start), and about 180 MB is FFmpeg and its libraries. Migrations could move to a separate job image if size matters.
- **`vercel.json` hardcodes the backend host** (`ca-fs03-api.salmonsea-d02a89f1...`). A static `vercel.json` cannot read environment variables in rewrites. `vercel.ts` was not used: its docs do not mark it generally available, its helpers need the extra `@vercel/config` package, and environment variables in rewrite destinations are not documented. If the Container App is recreated under another name or environment, update the host (see "Deployment").
- Video is served as the original uploaded file from the API (no HLS, no CDN). Duration is entered by the instructor (no probing without FFmpeg).
- Paid courses cannot be enrolled in yet (402).
- Lesson durations in the seed are made up, so they do not match the 60 s sample clip.
- The client bundle is about 720 kB in one chunk (Vite warns); route-level code splitting is not done yet.
- `<video>` Range requests the browser cancels itself show up as `ERR_ABORTED` in devtools; this is normal browser behaviour.

## Performance numbers

Measured locally on 2026-11-21: Docker Desktop 29.9.3 on Windows 11, 16 CPUs, 8 GB for Docker.

**API image** (`fs03-api:local`, `node:26-alpine`, production dependencies only, FFmpeg 8.1.3)

| Measure | Value |
|---|---|
| Image size (`docker image inspect`) | 974 MB (973,562,725 bytes) |
| Compressed export (`docker save \| gzip -1`), a proxy for registry pull size | 229 MB |

**Container cold start.** Measured from `docker compose up -d api` (container removed, Postgres already healthy) until `GET /api/health` on the host returns 200. This includes container creation, `prisma migrate deploy`, Node start and the first database query.

| Case | Runs | Result |
|---|---|---|
| Fresh database (applies the initial migration) | 1 | 2.38 s |
| Existing database (no pending migrations) | 5 | median 2.32 s (2.27–2.45 s) |
| `prisma migrate deploy` alone, no pending migrations | 3 | median 1.49 s |

About two thirds of the cold start is the migrate step. These are local numbers; Azure Container Apps adds image pull and scheduling time on a scale-from-zero start.

## Deployment

Production stack, set up 2026-11-21, alongside FS-04 in the same Azure resource group and Container Apps environment. Secret **values** live only in the git-ignored `FS-03/.env.production.local` and in Container App secrets; this section lists names only.

| Layer | Resource | Where / value |
|---|---|---|
| Frontend | Vercel project `nexvia-fs03` (Hobby), root directory `FS-03/client`, Vite preset, no environment variables | https://nexvia-fs03.vercel.app |
| API proxy | `FS-03/client/vercel.json` rewrites `/api/*` to the API host, so the session cookie stays first-party | — |
| Azure | Azure for Students, resource group `rg-nexvia`, Container Apps environment `cae-nexvia` (shared with FS-04, Consumption profile) | region **southeastasia** |
| API | Container App `ca-fs03-api`, external ingress → port 4100, 0.5 vCPU / 1 GiB, **min 1 / max 1** replica | https://ca-fs03-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io |
| Image | `ghcr.io/jinxbuilds/nexvia-fs03-api:<git sha>`, public package | first deployed tag `c6f9f6ce0596cf7ba085c6b17d1e112cdcc53699` |
| Database | Neon free, AWS **ap-southeast-1**, its own Neon endpoint (separate from FS-04), database `neondb` | pooled URL for the API, direct URL for migrations and the seed |
| Video storage | Local disk in the container, `UPLOADS_DIR=/data/uploads` (ephemeral) | S3 + CloudFront: **Planned** (P1) |
| Budget | shared `budget-nexvia-20` ($20/month) | subscription scope |

**Container App configuration**
- Secrets: `database-url`, `direct-database-url`, `jwt-secret`.
- Environment variables: `NODE_ENV=production`, `PORT=4100`, `TRUST_PROXY_HOPS=2`, `UPLOADS_DIR=/data/uploads`, `DATABASE_URL` (secretref `database-url`, pooled), `DIRECT_DATABASE_URL` (secretref `direct-database-url`), `JWT_SECRET` (secretref `jwt-secret`, newly generated for production). `MAX_VIDEO_BYTES` uses its default (500 MB).
- Probes, the same as FS-04: **startup** HTTP `GET /api/health` (5 s period, up to 30 failures for a Neon cold start); **liveness** TCP 4100 every 30 s; **readiness** TCP 4100 every 10 s. Liveness and readiness do not touch the database, so Neon free can suspend when idle.
- Replicas: **max 1**, because video files are on the replica's own disk (see "Known limitations"). Go back to max 2 after the S3 driver.
- Created with `az containerapp create --yaml`, from a file generated out of `ca-fs04-api`'s exported configuration. The file held secret values and was deleted right after.
- Start-up: `docker-entrypoint.sh` runs `prisma migrate deploy` over `DIRECT_DATABASE_URL`, then starts the API. The first start applied `20261121042332_init`.

**Local-only values** (`FS-03/.env.production.local`, git-ignored): `DATABASE_URL`, `DIRECT_DATABASE_URL`, `JWT_SECRET`, `SEED_USER_PASSWORD`.

**Seed.** Run once from a developer machine (`npm run db:seed` in `FS-03/server`). Settings for that run only:
- `NODE_ENV=development` (the seed refuses `production`);
- `DATABASE_URL` = the direct URL;
- `DB_TRANSACTION_TIMEOUT_MS=30000`;
- `SEED_VIDEO_PATH` empty;
- `UPLOADS_DIR` = an empty scratch folder, so the seed's orphan sweep could not touch local dev uploads.

Result: 11 accounts (1 admin, 2 instructors, 8 students) and 7 courses: 4 published (one paid), 1 draft, 1 pending review, 1 rejected. The seed also created 18 enrollments and no video rows.

**Production verification (2026-11-21), Completed and tested.** A script made the requests through `https://nexvia-fs03.vercel.app/api/...`: **25/25 checks passed.**
- Catalog: list (200, 4 courses), detail by slug (200), anonymous lesson 401.
- Auth: register a new student (201, role STUDENT), me (200), logout (then me 401). Cookie flags: `Path=/; HttpOnly; Secure; SameSite=Lax`.
- Rate limiting: `RateLimit-Policy: "20-in-15min"`. The partition key equals the hash prefix of the test machine's own public IPv4, so the limiter keys on the real client (`TRUST_PROXY_HOPS=2`).
- Enrollment: free course 201; paid course 402 (P1).
- Lesson access: enrolled lesson 200; a lesson of a course the student is not enrolled in 403.
- Quiz: the student view (4 questions) contains no `isCorrect` or other answer field; an attempt is graded server-side (201, score returned, no `isCorrect` in the response).
- Progress: completing a text lesson moved the course from 0/8 to 1/8 (12 %), and the enrollments list shows the same percent.
- Admin review queue: student 403; admin 200 with the pending course listed.
- Video: the seeded instructor created a draft course with a video lesson and uploaded the 10 MB sample (`bbb-60s-720p.mp4`, 10,058,063 bytes) straight to the Container App host (200, 2.4 s). The instructor then streamed it **through the Vercel URL** with `Range: bytes=0-1023`: **206**, `Content-Range: bytes 0-1023/10058063`, `video/mp4` (owners can preview drafts, no review needed). A student requesting the same draft video got 404.
- **Upload through the Vercel URL:** the same 10 MB `PUT` through the `/api` rewrite **succeeded** (200, 2.4 s, asset `UPLOADED`). No body-size limit was hit at 10 MB; larger files up to `MAX_VIDEO_BYTES` (500 MB) were not tried. The P1 presigned direct-to-S3 upload removes the API, and Vercel, from the upload path anyway.
- Clean-up: both temporary courses deleted (204), which also removes their video files. The test student `e2e.*@example.test` and its enrollment, quiz attempt and progress remain (there is no account-deletion endpoint).
- Browser: the deployed SPA renders the catalog. `/api/courses`, `/api/courses/categories` and `/api/auth/session` return 200 through the rewrite, with no console errors. An interactive sign-in and video playback in the browser was not part of this automated pass.

**Not deployed (yet)**
- Redis and the BullMQ workers (transcoding, certificates): **Planned** (P1).
- S3 + CloudFront video delivery: **Planned** (P1). Until then, uploaded videos are lost whenever the container restarts or a new revision is deployed.

**Operational notes**
- `az` from Git Bash: set `MSYS_NO_PATHCONV=1`.
- A new revision (for example a new image tag) starts with an empty `/data/uploads`.

---

## Log

### 2026-11-21 — P0 backend

- Scaffolded FS-03 (compose, env, init SQL, `make-env.mjs`), server package with the same pinned versions as FS-04.
- Schema + initial migration; auth; instructor course/section/lesson management with reordering; submit and admin review; public catalog; free enrollment; lesson access control; local-disk storage with Range streaming; quiz builder, student view and grading; progress.
- Tests: 64 passing (auth, instructor ownership and roles, review, catalog and enrollment, lesson access, video upload/Range, quiz leak, grading, progress). `npm run typecheck` and `npm run build` clean.
- Seed run against `fs03_dev` (with and without `SEED_VIDEO_PATH`); dev server smoke-checked (`/api/health`, catalog, categories, anonymous lesson → 401).
- npm 11 printed "install scripts not yet covered by allowScripts" for argon2, prisma, @prisma/engines and esbuild; checked that argon2 hashing, `prisma generate`/`migrate` and tsx all work without them.

### 2026-11-21 — P0 frontend and seed upload cleanup

- Built `FS-03/client` (see the feature table). Added `resumeLessonId` to enrollments with a test.
- Bugs found while clicking through and fixed: login ignored `?next=` when it differed from the role's home page; logout could land on the login page; a stale "not ready" message after editing; select widths; auth context lost on hot reload (dev only).
- Seed now removes unreferenced upload files and logs the result.
- Tests: server 68 passing, client 30 passing; typecheck and build clean.
- Sample media for local checks: `FS-03/sample-media/bbb-60s-720p.mp4` (git-ignored), a 60-second 720p trim made with ffmpeg from the official Blender download. **Attribution for the README:** *Big Buck Bunny* © 2008 Blender Foundation, www.bigbuckbunny.org, licensed under CC BY 3.0.

### 2026-11-21 — Production containers

- `server/Dockerfile`: build stage (`npm ci`, `prisma generate`, `tsc`), then a runtime stage with production dependencies only, running as the image's non-root `node` user, plus a `HEALTHCHECK` on `/api/health` and a `.dockerignore`.
  - FFmpeg is installed in the runtime image (`apk add ffmpeg`, 8.1.3), ready for the P1 transcoding worker.
  - `/data/uploads` is owned by `node` and set as `UPLOADS_DIR`.
  - `docker-entrypoint.sh` runs `prisma migrate deploy`, then `exec`s the API. `prisma` moved from devDependencies to dependencies for this.
- **Clean `npm ci` in Docker verified (removes the earlier "Pending" note):**
  - `prisma.config.ts` now reads `process.env.DATABASE_URL` instead of `env()`. `env()` threw during the `postinstall` `prisma generate` when the variable was unset.
  - Only `@prisma/engines` needs its install script, to download the schema engine for `migrate deploy`. It is approved in `package.json` `allowScripts`, pinned to 7.10.1. `argon2`, `esbuild` and `prisma` are recorded as denied; their scripts are a prebuild check, a dev-only binary check and a version check. The argon2 musl prebuild loads and hashes.
  - The runtime stage installs with `--ignore-scripts`, then runs `npm rebuild @prisma/engines`.
- `docker-compose.prod.yml`: Postgres, Redis, and the API with an `uploads` volume, using its own project name, volumes and port 4110. The `seed` service (profile `seed`) runs from the build stage with `NODE_ENV=development`, because `seed.ts` refuses to run in production. `SEED_VIDEO_PATH` is unset there.
- Checked against the running stack (healthy, migrations applied on first start, seeded):
  - Anonymous catalog and categories.
  - As a student:
    - login (cookie `HttpOnly` + `Secure`);
    - enrollments;
    - free enroll (201);
    - paid enroll (402, P1);
    - course outline;
    - text lesson, then complete (200);
    - quiz view (no correct-answer flags in the response), then an attempt (201, graded);
    - progress (50 %).
  - As an instructor: create course, section and video lesson; request an upload; PUT the 10 MB sample MP4 (200); stream it back with `Range: bytes=0-1023` (206, `bytes 0-1023/10058063`); delete the course (204).
  - As the admin: review queue (200). The same route as a student returns 403.
  - In the container: `ffmpeg -version` works, the process runs as uid 1000, and `/data/uploads` is writable.
- Client: an `apiUrl()` helper applies `VITE_API_BASE_URL` (empty = same origin) to API calls, server-issued upload URLs and video stream URLs, with a new test. Added `.env.example` and `vercel.json` (`/api/*` rewrite with a placeholder host, SPA fallback). The production build was served by a local stand-in for the Vercel rewrite in front of the container: the catalog renders the seeded courses through `/api`.
- Tests: server 68 and client 33 passing; typecheck and build clean.
- Image size and cold-start times recorded under "Performance numbers".

### 2026-11-21 — Deployment prep: proxy hops, migration URL, transaction timeout

Ported from the FS-04 deployment fixes.
- **Trust proxy:** production traffic passes two proxies, the Vercel edge (`/api/*` rewrite) and then the Azure Container Apps ingress. With `trust proxy` = 1, `req.ip` would be the Vercel edge address, so every browser behind the same edge node would share one auth rate-limit budget. The hop count is now `TRUST_PROXY_HOPS` (default 1; set to 2 in Azure). Limitation: a client calling the raw `*.azurecontainerapps.io` host directly can spoof one `X-Forwarded-For` hop. This is accepted, because Vercel has no fixed egress IPs to allow-list on the free plan.
- **Migrations through Neon:** `docker-entrypoint.sh` runs `prisma migrate deploy` with `DIRECT_DATABASE_URL` when it is set (Neon's pooled URL does not support migrate's advisory locks), and falls back to `DATABASE_URL`.
- **Transaction timeout:** `DB_TRANSACTION_TIMEOUT_MS` (default 5000, Prisma's default) is passed to the Prisma client. Seeding the Neon database from a developer machine needs more than 5 s per transaction; the API keeps the default.
- Tests: two new auth tests (per-client limit behind two hops; shared budget with one hop). Server 70 passing, typecheck and build clean.
- Status: **Completed and tested**.

### 2026-11-21 — Production deployment

- Built and pushed `ghcr.io/jinxbuilds/nexvia-fs03-api:c6f9f6c…` and smoke-tested it locally first: migrate over `DIRECT_DATABASE_URL`, then health and catalog 200.
- Created `ca-fs03-api` in `cae-nexvia` (max 1 replica), seeded Neon without video, and pointed `vercel.json` at the API. Vercel project `nexvia-fs03` imported with root `FS-03/client`.
- Production end-to-end check through Vercel: 25/25 passed. The 10 MB upload through the Vercel rewrite worked. See "Deployment".
- Status: **Completed and tested**.
