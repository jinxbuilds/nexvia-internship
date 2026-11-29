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
| Free enrollment | Completed and tested | Students only. Paid course → 402 `PAYMENT_REQUIRED` on the plain enroll route (no fake enrollment; paid courses are bought through checkout, see Payments). Re-enrolling is idempotent. |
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
| S3 storage driver: presigned direct browser upload + confirm step (`STORAGE_DRIVER=s3`) | Completed and tested (local and production, 2026-11-23) |
| S3 storage + CloudFront delivery: CloudFront signed playback (custom policy, per-asset wildcard), distribution `EDSLWHJHRIX52` | Completed and tested (local and production, 2026-11-23) |
| Stale upload clean-up (`AWAITING_UPLOAD` older than 24 h, hourly) + S3 lifecycle rule (abort incomplete multipart uploads after 1 day) | Completed and tested |
| BullMQ `transcode` queue + worker: FFmpeg → HLS 360p/720p (H.264/AAC, 6 s segments), VideoAsset UPLOADED → PROCESSING → READY / FAILED with retries, failure reason, manual retry, start-up/hourly reconciliation and stuck-job recovery | Completed and tested (local and production, 2026-11-24) |
| Signed HLS delivery through CloudFront (one folder-wildcard signature for every playlist and segment) | Completed and tested (production, 2026-11-24) |
| hls.js playback with quality menu, signature renewal and MP4 fallback; "Processing…" / Failed + Retry in the builder | Completed and tested locally (Chromium, ABR and manual switch). Production: quality switching verified via signed playlists/segments (master, both variant playlists and segments served and signed correctly); **not checked visually in a browser in production** |
| Safari playback (MSE / ManagedMediaSource through hls.js) | Implemented, not tested on a device |
| `job-fs03-transcode` (Manual trigger) started by the API after it queues a transcode, and by reconciliation while jobs wait; managed identity with a start-only role on that one job | Completed and tested (production, 2026-11-24). Replaced the KEDA redis trigger, which could not reach `ca-redis` |
| Payments: Razorpay Checkout (test mode; Stripe is unavailable in India) → verified signature or webhook creates the Payment + Enrollment idempotently; 20 % platform fee / instructor share. **Shared account rule:** every FS-03 order carries `notes.app = "fs03"`; the webhook answers 200 and logs (without applying) any event without that tag. | Completed and tested locally (21 server tests, 6 client tests); production check: 39/39 scripted checks (2026-11-27); dashboard webhook and a real Checkout purchase confirmed (2026-11-27) |
| Certificates (pdf-lib BullMQ job in the API process on 100 % completion, PDF in S3 `certificates/`, short-lived presigned download, public `/verify/:code`) | Completed and tested locally (14 server tests, 6 client tests); production check: 39/39 scripted checks (2026-11-27); dashboard webhook and a real Checkout purchase confirmed (2026-11-27) |
| Live classes (brief milestone 5): `LiveSession` (SCHEDULED → LIVE → ENDED), LiveKit tokens per role, room page with video grid and built-in chat, schedule/start/end for instructors, upcoming/live list for enrolled students | Completed and tested (13 server tests, 16 client tests; production scripted check 38/38; manual two-window test in production: video, chat, join/leave notices and end class all worked, 2026-11-27) |
| Revenue dashboard (Chart.js): instructor (own courses) and admin (platform totals) from SQL aggregations | Completed and tested locally (5 server tests, 4 client tests); production check: 39/39 scripted checks (2026-11-27); dashboard webhook and a real Checkout purchase confirmed (2026-11-27) |
| Admin > Courses: edit any course (published included), delete or archive (`Course.archivedAt`), audit log of admin changes | Completed and tested (177 server / 91 client tests; production check 13/13, 2026-11-28) |
| Payout ledger (`Payout`: PENDING / HELD / PAID, reference required, PAID final), Admin > Payouts, instructor earnings (earned = pending + on hold + paid out). A record of payouts made outside the app: no real money moves | Completed and tested (production check 13/13, 2026-11-28) |
| Admin > Platform revenue (sales, fee, instructor share, payouts owed / on hold / paid out, by month, top courses) | Completed and tested |
| Production API image (multi-stage, non-root, healthcheck, `prisma migrate deploy` on start, FFmpeg installed for the transcoding worker) + `docker-compose.prod.yml` | Completed and tested |
| Client production config: `VITE_API_BASE_URL`, `vercel.json` (`/api/*` rewrite + SPA fallback) | Completed and tested (the rewrite points at the deployed API host and every production check goes through it) |
| GitHub Actions (test + deploy) | Completed and tested (2026-11-27), see the 2026-11-27 CI/CD entry in the Log |
| FS-03 README (setup, architecture, deviations), OpenAPI, diagrams | Completed and tested (2026-11-27), see the 2026-11-27 documentation entry in the Log |

### P2 — extras if time remains

| Feature | Status |
|---|---|
| Moving lessons between sections | Planned |
| Free preview lessons | Planned |
| Course thumbnails | Planned |

---

## Decisions and deviations (copied into FS-03/README.md)

- **Extra VideoAsset status `AWAITING_UPLOAD`.** The brief lists UPLOADED / PROCESSING / READY / FAILED. The upload is two-step (register, then send bytes) so the P1 presigned-S3 flow fits without API changes; that needs a state for "registered, no file yet".
- **Course status `REJECTED`** added to DRAFT → PENDING_REVIEW → PUBLISHED, with a required reason.
- **Published courses stay editable** by their instructor without re-review (so a typo fix doesn't unpublish a course). Only PENDING_REVIEW locks content.
- **Enrollment is for students only.** Instructors and admins preview lessons through their role, not by enrolling, and do not record progress.
- **Quiz saves replace all questions.** Earlier attempts keep the score they were graded with.
- **Attempt results** show score and pass/fail only, so retries cannot reveal which options are correct.
- **Course percentage** = completed lessons / all lessons, rounded down (100 % only when everything is complete).
- **Transcoding runs as an event-driven Container Apps Job**, not an always-on worker, so 2 vCPU / 4 GiB is only billed while a video is processed. The API never runs FFmpeg.
- **HLS output keys are stored on the VideoAsset (`hlsKeys`)** so deleting a video needs no `s3:ListBucket`; the IAM policy is unchanged.
- **Stuck-job recovery.** A run that dies mid-transcode leaves its BullMQ job in the active list, where no new worker run and no jobId re-add would pick it up. Reconciliation (start-up and hourly) removes an unlocked job whose asset has been PROCESSING longer than `TRANSCODE_STUCK_AFTER_MS` (70 min = the 60 min replica timeout + margin) and queues it again, or marks it FAILED once 3 attempts are used. Tested in `tests/transcode-stuck.test.ts`.
- **Safari plays through hls.js, not native HLS.** Desktop Safari (MSE) and iOS/iPadOS 17.1+ (ManagedMediaSource) use the same signed loader as Chrome and Firefox. Native HLS would request child playlists and segments without the CloudFront query string and get 403. Older iOS falls back to the MP4. Not tested on a real device.
- **Redis has no persistence.** The database is the source of truth; reconciliation re-queues UPLOADED/PROCESSING videos after a Redis restart.
- **S3 bucket in ap-southeast-2 (Sydney), not ap-southeast-1.** The AWS account is an AWS "project" account whose service control policy only allows regional services in its home region, Sydney; `CreateBucket` in Singapore was refused by an explicit SCP deny. CloudFront and IAM are global. The API (Singapore) presigns locally and only makes a HEAD plus a 12-byte read per upload confirm to Sydney; viewers will be served from CloudFront edges.
- **Upload confirm step.** With S3 the browser PUTs straight to the bucket, so the API cannot inspect the bytes in flight. The presigned URL signs Content-Type and Content-Length (S3 refuses any other type or size), and `POST /api/instructor/videos/:id/complete` then checks existence, size and the magic bytes before marking the asset UPLOADED; a failing file is deleted.
- **Storage key per asset folder:** `videos/<lessonId>/<assetId>/original.<ext>` (both drivers), so one CloudFront policy `videos/<lessonId>/<assetId>/*` will also cover the HLS output added next.
- **The app's IAM user has no `s3:ListBucket`** (least privilege), so S3 answers a HEAD for a missing key with 403 instead of 404. The S3 driver treats both as "not uploaded yet" and logs a warning on 403.

- **Prices are in INR, charged through Razorpay.** Razorpay test mode settles in INR here, so `Course.currency` now defaults to `inr` and the migration `20261127052130_payments_certificates` set every existing course to `inr`. `priceCents` holds paise. Minimum price: 1.00 (Razorpay's minimum order); the instructor API refuses prices between 0.01 and 0.99.
- **A `Payment` row exists from the moment the order is created** (status CREATED) and becomes PAID when settled, instead of being created by the webhook. This lets the server check the paid amount against what it ordered and ties the order to one student and course; the brief's intent (webhook creates the paid Payment + Enrollment, idempotently) holds: whichever of the checkout confirmation and the webhook arrives first settles the order, exactly once.
- **Fee split** is 20 % rounded to the nearest paisa, the instructor gets the remainder, and the split is stored on the Payment when the order is created.
- **Certificate PDFs are generated by a BullMQ worker inside the API process** (queue `certificates`, prefix `fs03`), not a separate job, because rendering takes milliseconds. Certificates without a PDF are queued again at API start-up and hourly. Names on the PDF are copied when the certificate is issued.

## Known issues

- **2026-11-29:** ~~29 Nov smoke test: delete/archive actions (FS-04 comments and attachments; FS-03 admin course archive/delete) failed from the browser used for testing.~~ Resolved 29 Nov, not a bug: dialogs suppressed in the testing browser pane; delete/archive verified working in production.

## Known limitations (P0)

- **Seeded production courses have no video.** The production seed ran without `SEED_VIDEO_PATH` (the seed only attaches a video with the local driver), so seeded courses have text and quiz lessons only. Videos uploaded by instructors go to S3 and play through CloudFront. In the local prod compose stack (local driver) uploads are kept in the `uploads` named volume.
- **`npm audit`:** 3 high-severity findings, one chain: `prisma` CLI → `@prisma/config` → `effect` (ReDoS in `Schema.TemplateLiteral`). `prisma` is a production dependency because the image runs `prisma migrate deploy` on start, so the package ships in the runtime image. The API process never loads it; only the migrate step does, and only on our own config and schema. `audit fix --force` would downgrade to Prisma 6, so it was not applied. Re-check on the next Prisma 7 patch release.
- **Runtime image size (974 MB):** about 250 MB is the Prisma CLI and its dependencies (needed for migrate-on-start), and about 180 MB is FFmpeg and its libraries. Migrations could move to a separate job image if size matters.
- **`vercel.json` hardcodes the backend host** (`ca-fs03-api.salmonsea-d02a89f1...`). A static `vercel.json` cannot read environment variables in rewrites. `vercel.ts` was not used: its docs do not mark it generally available, its helpers need the extra `@vercel/config` package, and environment variables in rewrite destinations are not documented. If the Container App is recreated under another name or environment, update the host (see "Deployment").
- ~~Video is served as the original uploaded MP4 (no HLS yet).~~ Resolved 2026-11-24: READY videos play as HLS; the original MP4 remains the fallback while processing, after a failure, or where hls.js cannot run. The duration is now measured with ffprobe.
- **The API starts the transcode job instead of a KEDA scaler** (deviation from the plan). The KEDA redis scaler could not connect to `ca-redis`'s internal TCP ingress (`connection refused` on the short name, `i/o timeout` on the internal FQDN), while the API inside the environment could. Fixing that would have meant exposing Redis differently, so the job became Manual-trigger and the API starts it (see Deployment). A start that fails is retried by reconciliation, which runs at API start-up and **hourly**, so a video can wait up to an hour in that case (the original MP4 plays meanwhile).
- **A duplicate execution is possible and harmless.** Starts are spaced 30 s apart per API replica, and reconciliation only starts one while jobs are *waiting* (not while one is active). Two replicas, or a reconciliation in the seconds between an upload and the worker picking it up, can still start a second execution: it finds nothing to do and exits (measured: 46 s, exit code 0).
- **Live class chat is not stored.** It uses LiveKit's built-in chat (data messages inside the room), so history exists only while the room does: someone joining late sees nothing sent before, and nothing remains after the class ends. The planned `ChatMessage` table was therefore not created. Persisting it would need the API to receive the messages (LiveKit webhook or a server-side participant).
- Live classes: the automated client tests do not connect to real LiveKit (jsdom has no WebRTC); the real connection was verified by hand in two browser windows (see the last entries). A student whose token has expired can still stay connected until they leave (tokens only gate connecting). Ending a class deletes the room, which disconnects everyone.
- Lesson durations in the seed are made up, so they do not match the 60 s sample clip.
- The client bundle is about 720 kB in one chunk (Vite warns); route-level code splitting is not done yet.
- `<video>` Range requests the browser cancels itself show up as `ERR_ABORTED` in devtools; this is normal browser behaviour.

## Planned improvements

- **Replace window.confirm on destructive actions with an in-app confirm dialog (some browsers and embedded browsers suppress JS dialogs)** (Planned).
- **Retry a failed job start sooner than hourly** (Planned). A short timer in the API (for example every 5 minutes: start an execution if the wait list is not empty) would bound the delay after a failed start.
- **Make `JWT_SECRET` optional for the worker process** (Planned). The transcode worker loads the same environment schema as the API, which requires `JWT_SECRET`, so `job-fs03-transcode` is given the secret although the worker never signs or checks a token. Split the schema (or make the value optional when the worker entry point loads it) and remove the secret from the job.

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

**Transcoding** (sample `bbb-60s-720p.mp4`: 60 s, 1280×720, 10,058,063 bytes; one FFmpeg pass to 360p + 720p, `-preset veryfast`)

| Measure | Production (`job-fs03-transcode`, 2 vCPU / 4 GiB, 2026-11-24) | Local (16 CPUs, worker in `docker-compose.prod.yml`) |
|---|---|---|
| FFmpeg time | 24.3 s → **~24 s per minute of video** (0.40× real time) | 5.6 s |
| Whole job (download + probe + FFmpeg + upload) | 28.6 s (S3 download 1.3 s, upload of 22 files 2.6 s) | 6.0 s |
| 360p output | 6,565,955 bytes, 10 segments, peak 1.06 Mbit/s | 6,492,259 bytes |
| 720p output | 20,665,955 bytes, 10 segments, peak 3.48 Mbit/s | 19,730,843 bytes |
| Job cold start: execution start → worker ready (scheduling, image pull, Node start) | 45.8 s on a node without the image (pull 35.3 s); **21 s** on the final run (pull 6.9 s) | — |
| Worker ready → job picked up | 36–43 ms | 15 ms queue wait |
| Queue wait (enqueue → processing), API-started run | **20.8 s** | — |
| Upload confirmed → READY, no manual step (final run) | **48 s** | ~8 s |
| Idle exit after the queue empties (`--exit-when-idle`) | 11.4–11.6 s; whole execution 65–88 s | ~12 s |

The second production run (04:38) gave the same output sizes within 0.1 % and an FFmpeg time of 23.9 s. The first run's 737 s queue wait was the KEDA failure plus a manual start and is not representative.

## Deployment

Production stack, set up 2026-11-21, alongside FS-04 in the same Azure resource group and Container Apps environment. Secret **values** live only in the git-ignored `FS-03/.env.production.local` and in Container App secrets; this section lists names only.

| Layer | Resource | Where / value |
|---|---|---|
| Frontend | Vercel project `nexvia-fs03` (Hobby), root directory `FS-03/client`, Vite preset, no environment variables | https://nexvia-fs03.vercel.app |
| API proxy | `FS-03/client/vercel.json` rewrites `/api/*` to the API host, so the session cookie stays first-party | — |
| Azure | Azure for Students, resource group `rg-nexvia`, Container Apps environment `cae-nexvia` (shared with FS-04, Consumption profile) | region **southeastasia** |
| API | Container App `ca-fs03-api`, external ingress → port 4100, 0.5 vCPU / 1 GiB, **min 1 / max 2** replicas | https://ca-fs03-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io |
| Image | `ghcr.io/jinxbuilds/nexvia-fs03-api:<git sha>`, public package | first deployed tag `c6f9f6ce0596cf7ba085c6b17d1e112cdcc53699`; `5b6c7738…` (2026-11-23); current `2bbbb4d373cb24870add578ecdca3209c4e2ffde` (2026-11-24, API and transcode job) |
| Database | Neon free, AWS **ap-southeast-1**, its own Neon endpoint (separate from FS-04), database `neondb` | pooled URL for the API, direct URL for migrations and the seed |
| Video storage | S3 bucket `nexvia-fs03-media-24d0f3` (ap-southeast-2), delivered through CloudFront `d2wcw2jviskyq2.cloudfront.net` with signed URLs (`STORAGE_DRIVER=s3`, since 2026-11-23) | see "AWS media storage" |
| Budget | shared `budget-nexvia-20` ($20/month) | subscription scope |

**Container App configuration**
- Secrets: `database-url`, `direct-database-url`, `jwt-secret`, `aws-access-key-id`, `aws-secret-access-key`, `cloudfront-private-key-base64`.
- Environment variables: `NODE_ENV=production`, `PORT=4100`, `TRUST_PROXY_HOPS=2`, `UPLOADS_DIR=/data/uploads`, `DATABASE_URL` (secretref `database-url`, pooled), `DIRECT_DATABASE_URL` (secretref `direct-database-url`), `JWT_SECRET` (secretref `jwt-secret`, newly generated for production); since 2026-11-23 also `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID`, `AWS_ACCESS_KEY_ID` (secretref `aws-access-key-id`), `AWS_SECRET_ACCESS_KEY` (secretref `aws-secret-access-key`), `CLOUDFRONT_PRIVATE_KEY_BASE64` (secretref `cloudfront-private-key-base64`). `MAX_VIDEO_BYTES` uses its default (500 MB). `UPLOADS_DIR` is unused by the S3 driver and was left in place.
- Probes, the same as FS-04: **startup** HTTP `GET /api/health` (5 s period, up to 30 failures for a Neon cold start); **liveness** TCP 4100 every 30 s; **readiness** TCP 4100 every 10 s. Liveness and readiness do not touch the database, so Neon free can suspend when idle.
- Replicas: **min 1 / max 2** (was max 1 while videos lived on the replica's own disk; raised on 2026-11-23 with the S3 switch).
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

**AWS media storage (created 2026-11-22, account on the AWS Free plan, profile `nexvia`)**

| Resource | Name / ID | Notes |
|---|---|---|
| S3 bucket | `nexvia-fs03-media-24d0f3`, **ap-southeast-2** | Block Public Access (all four) on; Object Ownership `BucketOwnerEnforced`; default encryption SSE-S3 (AES256, bucket key on); CORS: origins `http://localhost:5174` (the FS-03 dev client; was 5173, FS-04's port, until 2026-11-23), `https://nexvia-fs03.vercel.app`, methods PUT/GET/HEAD, header `content-type`, expose `ETag`; lifecycle `abort-incomplete-uploads` on `videos/` (1 day) |
| IAM user | `nexvia-fs03-app` | Inline policy `fs03-media-videos`: `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::nexvia-fs03-media-24d0f3/videos/*` only. One access key |
| CloudFront public key | `nexvia-fs03-media-key` (`K3ENQAKNNPL7M9`) | RSA 2048, generated locally; the private key exists only in `.env.production.local` |
| CloudFront key group | `nexvia-fs03-media-keys` (`caa7cfe3-b1a3-49aa-8941-dab75a0429eb`) | The distribution's trusted key group |
| Origin Access Control | `nexvia-fs03-media-oac` (`E2R63K9CWUL0ZL`) | S3, sigv4, always sign |
| Response headers policy | `nexvia-fs03-media-cors` (`6924cd9c-91ab-4efe-bcc3-e4b013b5e092`) | CORS for the two app origins (`http://localhost:5174`, `https://nexvia-fs03.vercel.app`), GET/HEAD/OPTIONS, allows `Range`, exposes `Content-Range, Content-Length, Accept-Ranges` |
| CloudFront distribution | `EDSLWHJHRIX52`, **`d2wcw2jviskyq2.cloudfront.net`** (created 2026-11-23, after AWS Support verified the account) | Origin = the bucket's regional domain with the OAC; viewer protocol redirect-to-https; GET/HEAD/OPTIONS; managed `CachingOptimized`; the CORS response headers policy; trusted key group `nexvia-fs03-media-keys`; PriceClass_200; http2and3; IPv6. No default root object and no alternate domain |
| Bucket policy | `AllowCloudFrontReadViaOAC` | `s3:GetObject` on `nexvia-fs03-media-24d0f3/*` for principal `cloudfront.amazonaws.com` only, condition `AWS:SourceArn` = `arn:aws:cloudfront::<account-id>:distribution/EDSLWHJHRIX52`. Policy status: not public |

Deployed to production on 2026-11-23 (`STORAGE_DRIVER=s3`, max 2 replicas).

**S3 driver environment variables (names only):** `STORAGE_DRIVER`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID`, `CLOUDFRONT_PRIVATE_KEY_BASE64`, and the optional `S3_UPLOAD_URL_TTL_SECONDS` (900) and `CLOUDFRONT_URL_TTL_SECONDS` (1800). All seven required values are in `.env.production.local` (`CLOUDFRONT_DOMAIN` added 2026-11-23).

**Queue and transcoding (created 2026-11-24)**

| Resource | Configuration |
|---|---|
| Container App `ca-redis` | `redis:7-alpine` (7.4.12), 0.25 vCPU / 0.5 GiB, min 1 / max 1, **internal TCP ingress** 6379 (`ca-redis.internal.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io`). Started as `redis-server --requirepass $REDIS_PASSWORD --maxmemory 200mb --maxmemory-policy noeviction --save "" --appendonly no`; secret `redis-password`. No persistence: lost jobs are re-queued by the API's reconciliation (database is the source of truth). Shared later with FS-04 under its own key prefix. |
| Container Apps Job `job-fs03-transcode` | **Manual trigger** (parallelism 1, completion count 1; was an event trigger with a KEDA redis rule until 2026-11-24, see the log), image `1703672…`, command `node dist/worker.js --exit-when-idle` (skips the migrate entrypoint), 2 vCPU / 4 GiB, replica timeout 3600 s, retry limit 0 (BullMQ owns retries). Secrets: `database-url`, `jwt-secret`, `aws-access-key-id`, `aws-secret-access-key`, `redis-url` (the KEDA rule's `redis-password` secret was removed on 2026-11-24; `ca-redis` keeps its own). Env: `NODE_ENV`, `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `QUEUE_PREFIX=fs03` and the secretrefs. No CloudFront key. |
| `ca-fs03-api` | Secret `redis-url` → `REDIS_URL`, `QUEUE_PREFIX=fs03`, `TRANSCODE_JOB_RESOURCE_ID` = the job's resource id, image `1703672153c9778f1c1381956497d56bdec80c08` (revision `ca-fs03-api--0000003`). **System-assigned managed identity** (principal `3ffc3f21-7f9b-4d21-b68d-110ce4768f74`). |
| Custom role `FS-03 Transcode Job Starter` (`a604c0f4-6fa2-4813-8cee-cc96af5fe44b`) | Actions: `Microsoft.App/jobs/start/action` only (no read, no data actions). Assignable scope `rg-nexvia` (Azure does not accept a single resource there). **One assignment**: the API's identity, scope = `…/providers/Microsoft.App/jobs/job-fs03-transcode` only. The start call works without `jobs/read`. |

**How a run starts.** After queuing a transcode the API calls `POST https://management.azure.com/<job id>/start?api-version=2024-03-01` with a token from the managed identity endpoint (`IDENTITY_ENDPOINT` / `IDENTITY_HEADER`, injected by Container Apps), at most once per 30 s per replica (`src/queue/job-starter.ts`). Reconciliation (start-up and hourly) starts a run when the wait list is not empty. The worker drains the queue and exits after 10 s idle.

**Wait-list key (checked in the installed BullMQ 6.7.8).** A plain (non-prioritised) job is `LPUSH`ed onto the Redis **LIST** `<prefix>:<queue>:wait` → `fs03:transcode:wait`; a running job holds `fs03:transcode:<jobId>:lock`, and `job.remove()` refuses a locked job. The reconciliation's "jobs waiting" check reads this list's count.

Created through the ARM API (`az rest`) from generated JSON bodies that were deleted right after: `az containerapp create` could not take the `sh -c` start command, and `az containerapp job update --scale-rule-metadata` saved the KEDA rule with empty metadata.

**Operational notes**
- `az` from Git Bash: set `MSYS_NO_PATHCONV=1`.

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

### 2026-11-22 — S3 storage driver, direct upload, CloudFront signing (CloudFront pending)

- **Server:**
  - `StorageService` is now driver-neutral: async `uploadTarget` with `completeUrl`, `stat`, `readHead`, `delete`, `playbackUrl`. `save`/`read` stay on the local driver.
  - New `S3Storage` (`src/storage/s3.ts`):
    - presigned PUT that signs `content-type` and `content-length`; SDK checksum calculation is `WHEN_REQUIRED`, so no empty-body checksum ends up in the URL;
    - HEAD / ranged GET / DELETE;
    - CloudFront signed URLs with a custom policy on `videos/<lesson>/<asset>/*`.
  - The driver is chosen by `STORAGE_DRIVER` (default `local`); the S3 variables are required only for `s3`.
  - New `POST /api/instructor/videos/:assetId/complete`. `PUT …/content` returns 409 `DIRECT_UPLOAD_REQUIRED` for S3 assets.
  - Playback:
    - the lesson payload adds `video.streamExpiresAt`; for S3 assets `streamUrl` is the signed URL, built only after the access check;
    - `GET /api/lessons/:id/video` redirects (302) to a fresh signed URL for S3 assets;
    - rows from another driver are not offered for playback.
  - Stale `AWAITING_UPLOAD` assets older than 24 h are removed at start-up and then hourly (`removeStaleUploads`).
  - The seed only attaches `SEED_VIDEO_PATH` with the local driver.
- **Client:**
  - Direct uploads go without cookies (`withCredentials` only for API paths) and still show progress. A "Checking…" step then calls `completeUrl`.
  - A refusal from storage shows its own message.
  - The player keeps the URL it started with, because a lesson refetch signs a new URL and swapping it in would restart the video. When the URL has expired, it fetches a fresh one once and continues at the same position.
- **AWS** (see "AWS media storage"):
  - Bucket, IAM user, key pair, key group, OAC and CORS policy created.
  - The first `CreateBucket`, in ap-southeast-1, was refused by the account's SCP (home region Sydney), so the bucket is in ap-southeast-2.
  - `CreateDistribution` was refused pending account verification; an AWS Support case is open.
- **Tests:**
  - Server: 80 passing. New `tests/video-s3.test.ts` uses an in-memory S3 client and a test RSA key; `video.test.ts` gained layout and stale clean-up tests.
  - Client: 37 passing.
  - Typecheck and build clean.
- **Real upload test, Completed and tested.** The local API ran with the S3 driver against the dev database and the real bucket, using the app user's keys. A script made the requests: **16/16 passed.**
  - The presigned PUT targets `nexvia-fs03-media-24d0f3.s3.ap-southeast-2.amazonaws.com` and signs `content-length;content-type;host`.
  - Complete before any upload → 409 `UPLOAD_NOT_FOUND`. S3 answered the HEAD with 403, as expected without `ListBucket`.
  - S3 itself refused a body of another size (403) and another Content-Type (403).
  - A same-size non-video file was accepted by S3 (200, `Access-Control-Allow-Origin: http://localhost:5173`); the complete step rejected it (415) and deleted it.
  - The 10 MB sample (`bbb-60s-720p.mp4`, 10,058,063 bytes) went straight to S3: 200 in 3.1 s.
  - Complete → 200 `UPLOADED`; a second complete → 409; the DB row has driver `S3` and the matching key.
  - `PUT` through the API → 409.
  - `head-object`: 10,058,063 bytes, `video/mp4`, **SSE AES256**.
  - Anonymous GET of the object (virtual-hosted and path-style URLs) → **403** `AccessDenied`. Anonymous bucket listing → 403.
  - The app user cannot list the bucket, write outside `videos/`, or read the bucket policy (all AccessDenied).
  - Deleting the course through the API (204) removed the object; the bucket is empty again. The test instructor account remains in the dev database (there is no account-deletion endpoint).
  - Playback was not tested (no distribution yet).
- **Status:**
  - S3 upload path: **Completed and tested**.
  - CloudFront playback: **Implemented, not tested** against CloudFront.
  - Production unchanged: local driver, max 1 replica.

### 2026-11-23 — CloudFront distribution and local playback test

- AWS Support verified the account. Created distribution `EDSLWHJHRIX52` (`d2wcw2jviskyq2.cloudfront.net`) with the existing OAC, key group and CORS response headers policy, then the bucket policy that allows `s3:GetObject` only for this distribution (`AWS:SourceArn`). See "AWS media storage".
- Fixed the localhost CORS origin on the bucket and the response headers policy: `http://localhost:5173` → `http://localhost:5174`. 5173 is FS-04's dev port; the FS-03 dev client runs on 5174, so a browser upload from the local course builder would have been refused.
- Lock-down, once Deployed: anonymous S3 GET → 403 `AccessDenied`; unsigned CloudFront URL → 403 `MissingKey`; `http://` → 301 to `https://`.
- **Local end-to-end test, Completed and tested.** The local API ran with `STORAGE_DRIVER=s3` against the dev database, the real bucket and the distribution; the client ran on 5174.
  - Browser (in-app browser): registered a test instructor, created a draft course, section and video lesson in the course builder, and uploaded the 10 MB sample. The built-in browser cannot open the OS file picker, so the file was attached to the page's file input from a script; the app's own upload code then ran: presigned PUT straight to S3, then `complete` → 200. The object landed under `videos/<lesson>/<asset>/original.mp4`, 10,058,063 bytes.
  - Browser playback on the Preview page: the `<video>` source is `d2wcw2jviskyq2.cloudfront.net` with `Policy`, `Signature` and `Key-Pair-Id`; it played, then seeked to 45 s and kept playing (duration 60 s, no media error).
  - Scripted checks, **13/13 passed**:
    - the lesson payload returns a signed CloudFront URL plus `streamExpiresAt`;
    - `Range: bytes=0-1023` → **206**, `Content-Range: bytes 0-1023/10058063`, `video/mp4`, `Access-Control-Allow-Origin: http://localhost:5174`; a mid-file range (`bytes=5000000-5001023`) → 206 with the matching `Content-Range`;
    - one changed character in `Signature` → 403 `AccessDenied`;
    - the URL without its query → 403 `MissingKey`; an anonymous S3 GET of the real object → 403 `AccessDenied`;
    - a URL signed with the same key and policy shape but a 1-second expiry → 206 at once, **403** `AccessDenied` 3 s later;
    - `GET /api/lessons/:id/video` as the owner → 302 to a signed CloudFront URL;
    - a newly registered student who is not enrolled → 404 on the lesson and on `/video`, with no URL or signature in either response (the course is a draft; a published course cannot be deleted, so the check stayed on a draft).
  - Clean-up: the course was deleted through the API (the builder's Delete button uses a native confirm dialog that the automated browser dismisses) → 204; the bucket is empty again. The test instructor and student accounts remain in the dev database.
- Server tests: 80 passing.
- Status: CloudFront delivery **Completed and tested** locally; production switch-over next.

### 2026-11-23 — Production switch to S3 + CloudFront

- Image `ghcr.io/jinxbuilds/nexvia-fs03-api:5b6c7738ec1f84015214c26e3e63d8d14f8b89b1` built locally and pushed by the user (this machine's Docker had no stored ghcr login). Checked anonymously before deploying: an anonymous registry token fetched the manifest (200), and the ghcr digest equals the local build (`sha256:3948912f…`).
- `ca-fs03-api`: added the three secrets and the S3/CloudFront variables, `STORAGE_DRIVER=s3`, image `5b6c773…`, max replicas 1 → 2. A script read the values from `.env.production.local` and printed none of them. Revision `ca-fs03-api--0000001` became Healthy with 100 % traffic; `/api/health` → ok.
- `main` fast-forwarded to `5b6c773` and pushed; Vercel rebuilt `nexvia-fs03` with the direct-to-S3 upload client.
- **Production end-to-end check (through `https://nexvia-fs03.vercel.app`), Completed and tested.**
  - Upload: a script registered a test instructor (`e2e.s3.instructor.*@example.test`), created a draft course, section and video lesson, and uploaded the 10 MB sample with the same calls the course builder makes, sending `Origin: https://nexvia-fs03.vercel.app`: presign 201; PUT straight to `nexvia-fs03-media-24d0f3.s3.ap-southeast-2.amazonaws.com` 200 in 4.0 s with `Access-Control-Allow-Origin: https://nexvia-fs03.vercel.app`; complete 200 `UPLOADED`. The upload was scripted rather than clicked, so that no password was typed into the production site from the automated browser.
  - Scripted checks, **13/13 passed** (the same set as the local test): signed CloudFront URL + `streamExpiresAt`; 206 with `Content-Range: bytes 0-1023/10058063` and a mid-file range, `Access-Control-Allow-Origin: https://nexvia-fs03.vercel.app`; tampered signature 403; unsigned URL 403 `MissingKey`; anonymous S3 GET of the real object 403; 1-second URL 206 at once and 403 after expiry; `/video` 302 for the owner; a non-enrolled student 404 with no URL.
  - Browser, on the `https://nexvia-fs03.vercel.app` origin: a `<video crossorigin="anonymous">` with a fresh signed URL played, seeked to 45 s and kept playing (duration 60 s, no media error); a CORS `fetch` with `Range: bytes=100-199` → 206, `Content-Range: bytes 100-199/10058063`.
  - Clean-up: the test course was deleted (204) and the bucket is empty again. The test instructor and student accounts remain (there is no account-deletion endpoint).
- Removed the "ephemeral disk, 1 replica" limitation.
- Status: **S3 storage + CloudFront delivery — Completed and tested.**

### 2026-11-24 — BullMQ + FFmpeg HLS transcoding (P1, brief milestone 2)

- Branch `feat/fs03-transcode` (worktree): commits `0ec7286` (server: queue, worker, schema, tests, compose) and `2bbbb4d` (client: hls.js playback, processing status); merged into `main` with `--no-ff` as `7ae8005` and pushed. All four suites passed on the merge commit: FS-03 server 104, FS-03 client 57, FS-04 server 81, FS-04 client 39.
- Migration `20261123173908_video_transcoding` (additive): `durationSeconds`, `transcodeAttempts`, `failureReason`, `processingStartedAt`, `readyAt`, `hlsMasterKey`, `hlsKeys`, `renditions`, index on `status`.
- Bugs found on the way: a course with a PROCESSING or FAILED video could not be submitted for review (fixed, the original plays); FFmpeg wrote backslash paths into the master playlist on Windows (fixed).
- Local end-to-end (dev stack + `npm run worker`, Chromium): upload through the builder → "Processing…" → READY; HLS from the local route, ABR 360p → 720p and a manual switch to 360p.
- Image `ghcr.io/jinxbuilds/nexvia-fs03-api:2bbbb4d…` (digest `sha256:45a12d87…602e`) smoke-tested in `docker-compose.prod.yml` (worker transcoded the sample in 6.0 s; `--exit-when-idle` exited cleanly), pushed, and pulled anonymously.
- Azure: created `ca-redis` and `job-fs03-transcode`; `ca-fs03-api` got `REDIS_URL` and the new image (see "Queue and transcoding" under Deployment). The password is in `.env.production.local` and the `redis-password` secret only. Checked inside `ca-redis`: NOAUTH without the password, PONG with it, `noeviction`, 200 MB, `save ""`.
- **Production check (scripted, through `https://nexvia-fs03.vercel.app`), seeded instructor:**
  - Draft course "Transcode check (temporary)" with a VIDEO lesson; presigned PUT straight to S3 (200, 10.1 MB in 13.7 s); confirm → UPLOADED at 03:39:46 UTC.
  - The API queued the job: `fs03:transcode:wait` and the job hash `fs03:transcode:d8e0b807-…` were in Redis.
  - **KEDA did not start the job.** System log, right after the job was created: `KEDAScalerFailed: connection to redis failed: dial tcp 100.100.226.37:6379: connect: connection refused` (×3, with `ScaledJobCheckFailed`), then silence. After switching the rule to the internal FQDN: `dial tcp 100.100.0.210:6379: i/o timeout` once, then no further entries and no execution within ~3 min. The API itself reaches `ca-redis:6379` (it queued the job). `ca-redis` was not changed.
  - Fallback: one run started manually at 03:51:16 (`job-fs03-transcode-qklkgjq`) → PROCESSING → **READY at 03:52:31**; execution Succeeded at 03:52:45.
  - Signed master from CloudFront 200 (`application/vnd.apple.mpegurl`, 640x360 + 1280x720); each variant playlist 200; `seg_000.ts` of each rendition 200 (`video/mp2t`, `Cache-Control: public, max-age=31536000, immutable`).
  - Unsigned segment 403 `MissingKey`; tampered signature 403; the same signature on another asset's folder 403; signature expired 60 s ago 403; a 4-second signature 200 at once and 403 7 s later.
  - ffprobe: 360p segment h264 Main 640×360 + AAC LC; 720p segment h264 Main 1280×720 + AAC LC.
  - Anonymous lesson request 401; the other seeded instructor (not owner, not enrolled; the course is a draft) 404 with no URL in the body, and 404 on the HLS route.
  - Performance: see "Transcoding" under Performance numbers.
  - The test course was kept for a browser playback and quality-switch check; that check was skipped and the course deleted on 2026-11-27 (see the last entry).
- Status at the end of this check: transcoding and signed HLS delivery **Completed and tested**; hls.js playback **Completed and tested locally**, production quality switching verified via signed playlists/segments, not checked visually in a browser; KEDA trigger not working (replaced the same day, see the next entry); Safari **Implemented, not tested on a device**.

### 2026-11-24 — Manual-trigger transcode job started by the API (replaces KEDA)

- **KEDA diagnosis (timeboxed).** With the rule on the internal FQDN, a fresh upload at 04:05 gave `KEDAScalerFailed: connection to redis failed: dial tcp 100.100.0.210:6379: i/o timeout` (+ `ScaledJobCheckFailed`) and no execution: the name resolves, but KEDA cannot open a TCP connection to the environment's internal ingress, while the API inside the environment can. Not a DNS or auth error. Left there, because the fix would mean changing how `ca-redis` is exposed.
- **Code** (`1703672`, then a test for the active-job case): `src/queue/job-starter.ts` gets a managed identity token and starts the job; `queueTranscode` starts it after a successful enqueue (in the background), and `reconcileTranscodes` starts it when the wait list is not empty. 30 s spacing per replica; failures logged, retried by reconciliation. No-op without `TRANSCODE_JOB_RESOURCE_ID` (local development keeps `npm run worker`). Tests (`tests/job-starter.test.ts`, 7): token request with the identity header; exact job URL; token reuse and spacing; a 403 does not throw and does not block the next try; no-op when unconfigured; upload → start; reconciliation starts only while jobs wait, and not while the job is active and locked. Server suite: 111 passing.
- **Azure:** job switched to Manual trigger (KEDA rule removed) and to image `1703672…`; `ca-fs03-api` got a system-assigned identity, `TRANSCODE_JOB_RESOURCE_ID` and the new image (revision `0000003`); custom role with `Microsoft.App/jobs/start/action` only, assigned to that identity at the job's scope only. The role JSON was shown and approved before creation.
- **Production check, no manual step:**
  - On start-up the new revision's reconciliation found the video still queued from the KEDA test (`queued: 1`) and started `job-fs03-transcode-ezgpvxu` (`reason: reconcile`) → READY at 04:37:49.
  - Fresh upload (replacing the test lesson's video) confirmed at 04:38:20: the API started `job-fs03-transcode-p7zsr22` (04:38:19) → worker ready 04:38:40 (image pull 6.9 s) → job picked up (queue wait 20.8 s) → FFmpeg 23.9 s → **READY at 04:39:08, 48 s after the confirm**; the worker exited at 04:39:20 (exit 0).
  - A **second confirm** of the same upload → 409 `ALREADY_UPLOADED`; nothing queued or started.
  - A **duplicate execution** started by hand while `p7zsr22` was running (`jp1e5vt`, 04:38:38) found nothing to do, waited while the other run's job was active, and exited at 04:39:19 with code 0.
  - Reconciliation during an active job could not be timed in production (an API restart takes longer than the ~25 s PROCESSING window); it is covered by the new test.
- Status: **automatic transcode job start — Completed and tested (production)**. The test course "Transcode check (temporary)" was deleted on 2026-11-27 without the browser playback check (see the last entry).

### 2026-11-27 — Payments (brief milestone 7) and certificates (brief milestone 6)

Branch `feat/fs03-payments-certificates`. Migration `20261127052130_payments_certificates` (additive, plus `UPDATE "Course" SET currency = 'inr'`): `EnrollmentSource.PURCHASE`, `Payment`, `ProcessedPaymentEvent`, `Certificate`, default currency `inr`.

**Payments (Razorpay test mode; code copied from FS-04's patterns, nothing shared)**
- `POST /api/courses/:id/checkout` creates a Razorpay Order for the course price (INR, `notes = { app: "fs03", courseId, userId }`) and stores a `Payment` (CREATED) with the 20 % fee and the instructor share. The course page's **Buy for ₹…** button opens Razorpay Checkout (`checkout.js`, loaded on first use).
- `POST /api/courses/:id/checkout/confirm` verifies `HMAC-SHA256(order_id|payment_id, key secret)` in constant time; the order must belong to the caller and the course.
- `POST /api/payments/webhook` (raw body, before `express.json()`): verifies `X-Razorpay-Signature` with the webhook secret, handles `payment.captured` and `order.paid`, dedupes on `x-razorpay-event-id` (`ProcessedPaymentEvent`), checks the paid amount and currency against the stored order. Settling is one conditional update (`CREATED → PAID`) plus an enrollment upsert, so the confirmation and both webhook events can race and apply once.
- **Shared account rule:** any event whose order/payment notes lack `app = "fs03"` (FS-04 subscription events, untagged payments) → 200 `ignored`, logged, nothing applied; an fs03-tagged event for an unknown order is ignored the same way.
- Keys are only checked for the `rzp_test_` prefix (env validation); `RAZORPAY_WEBHOOK_SECRET` is a new random value in `FS-03/.env` and `.env.production.local`.

**Revenue dashboard**
- `GET /api/instructor/revenue` and `GET /api/admin/revenue`: one SQL aggregation per figure (PAID payments by month in UTC, per course sales and amounts, enrollments, completions = enrollments whose student completed every lesson). Instructors see their own courses; admins see platform totals with the fee kept and the amount owed to instructors. Client: `/teach/revenue` and `/admin/revenue` with Chart.js (`react-chartjs-2`): revenue by month, sales per course, tiles, per-course table.

**Certificates**
- Completing the last lesson (lesson complete, or a passing quiz attempt, after commit) creates the `Certificate` (code `FS3-XXXX-XXXX-XXXX`, 12 characters from a 30-letter alphabet without look-alikes, from a CSPRNG) and queues a `certificates` job (BullMQ, prefix `fs03`, worker inside the API process). The job renders an A4 PDF with pdf-lib (name, course, date, instructor, code, verification link) and stores it under `certificates/<id>.pdf` through the storage driver.
- `GET /api/certificates/:id/download` → short-lived presigned S3 URL (`CERTIFICATE_URL_TTL_SECONDS`, default 300; with the local driver the API's own `/file` route). Owner only (others → 404). Public `GET /api/certificates/verify/:code` (rate limited, shows only name, course, instructor and date) and the `/verify/:code` page.
- Issuing never fails the lesson completion that triggered it; certificates still without a PDF are queued again at start-up and hourly.

**Tests (local, real Postgres and Redis):** server **153 passing** (was 111): payments 21 (signature valid/invalid/tampered/replayed by another account or for another course; webhook signature missing/wrong/altered body; idempotency by event id and across `payment.captured` + `order.paid`; confirmation vs webhook race; foreign-event ignore for FS-04-tagged, untagged, subscription and unknown-order events; amount mismatch; fee split incl. rounding for every amount 100–5000), revenue 5 (figures against known inputs, other instructor excluded, unpaid orders excluded, admin totals, roles), certificates 14 (not at 99 %, issued once at 100 % incl. concurrent calls, not for non-enrolled, PDF stored, regeneration skipped, non-Latin names, S3 key and presigned URL with 300 s expiry, worker in the API process, reconciliation, download owner-only, verification and code format). Client **72 passing** (was 57): purchase flow (paid, dismissed, failed, bad signature, order error), revenue dashboards (figures fed to the charts), certificate download and public verification. Client and server builds pass.
- **Not tested:** the Razorpay Checkout window itself (its script is mocked in the client tests; no browser check was run), and the Checkout test card number shown on the course page (taken from Razorpay\x27s test-mode documentation, not exercised).
- Status: **Completed and tested locally**.

**Deployment (2026-11-27)**
- IAM (shown and approved first): inline policy `fs03-media-videos` of `nexvia-fs03-app` now has a second statement `CertificateObjects`: `s3:PutObject` and `s3:GetObject` on `arn:aws:s3:::nexvia-fs03-media-24d0f3/certificates/*` (no delete). The videos statement is unchanged.
- Image `ghcr.io/jinxbuilds/nexvia-fs03-api:144166824efbcc91752e6003d3d228fc6ecf265e` (digest `sha256:cdd68a68…7baf`) built locally and pushed by the user; an anonymous registry token fetched the manifest (200) and the digest equals the local build.
- `ca-fs03-api` (approved first): new secrets `razorpay-key-secret`, `razorpay-webhook-secret` (→ `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`), env `RAZORPAY_KEY_ID` (rzp_test_ prefix checked by the script), `APP_BASE_URL=https://nexvia-fs03.vercel.app`, new image; revision `ca-fs03-api--0000004` Healthy, 100 % traffic. Start-up applied migration `20261127052130_payments_certificates` to Neon. The transcode job was not changed (it keeps image `1703672…`).
- Razorpay dashboard webhook for FS-03: **created by the user at 11:15 (dashboard time) and verified** (see "Real purchase" below): URL `https://ca-fs03-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io/api/payments/webhook`, events `payment.captured` and `order.paid` only, alert email set.

**Production check (scripted, through https://nexvia-fs03.vercel.app; the webhook calls go straight to `ca-fs03-api`) — 39 passed, 0 failed.** A script registered a test instructor, three students and used the seeded admin to approve a ₹499.00 course (`Payments check … (temporary test)`).
- Checkout: plain enroll of the paid course → 402; checkout creates a real order in Razorpay's test API (read back: `notes.app = "fs03"`, 49,900 INR); only the `rzp_test_` key id is returned; anonymous → 401; instructor price below 1.00 refused.
- Payment signature: invalid → 400 and nothing granted; a valid signature replayed by another account → 404; valid → 200 and enrolled (`PURCHASE`); repeated → 200 with one enrollment. **The signature was computed by the script with the key secret** (it stands in for Razorpay Checkout's result), so the real Checkout window was not exercised.
- Webhook (signed by the script with the webhook secret): no signature and wrong secret → 400; signed events tagged `fs04`, untagged, and an FS-04 `subscription.charged` → 200 ignored and nothing granted; `payment.captured` → enrolled; the same event id again → `duplicate`; `order.paid` for the same payment → 200 with no second enrollment; an fs03-tagged event for an unknown order → 200 ignored.
- Revenue: the instructor view shows 2 sales, 998.00 gross, 199.60 fee, 798.40 share; admin platform totals include them and fee + share = gross; students → 403; after one student completed the course: 1 of 2 completed (50 %).
- Certificate: none before completion; completing the only lesson issued it and the job (in the API process) stored the PDF; the download link is a presigned URL on `nexvia-fs03-media-24d0f3.s3.ap-southeast-2.amazonaws.com/certificates/…` with `X-Amz-Expires=300` and serves a 1,644-byte `application/pdf`; a tampered signature and the unsigned object URL → 403; other students → 404; the public verification confirms the code (no email or user id in the response), accepts lower case, unknown code → 404; `/verify/:code` is served by the SPA.
- Left behind: the test course (a course with enrollments cannot be deleted), its 2 payments and the test accounts. They appear in the platform revenue figures until the production data is reset.
- **Real purchase (user, in the browser, 11:21 dashboard time):** a student bought the ₹499.00 test course through Razorpay Checkout with the test card. The course then showed 3 paid sales, 3 enrollments and ₹1,497.00 gross (was 2 / 2 / ₹998.00). The Razorpay dashboard's delivery log shows both events sent to the FS-03 webhook answered **200**: `payment.captured` (`evt` ending `…SlL8k9T`) and `order.paid` (`…b2NHEEo`), both at 11:21:23. Which of the checkout confirmation and the webhook settled the order first was not observable (the Container App log stream holds almost no request lines); both paths are idempotent and covered by tests, and the course shows one enrollment for the purchase.
- Not tested in a browser: the failed-payment and closed-window paths of Checkout (covered by client tests with Checkout mocked).
- Status: **Payments, revenue dashboard and certificates — Completed and tested (production: scripted checks and one real test-mode purchase)**; FS-03 Razorpay webhook **Completed and tested**.

### 2026-11-27 — Live classes (brief milestone 5)

**Model and API**
- `LiveSession` (course, title, scheduledAt, status `SCHEDULED/LIVE/ENDED`, unique `roomName` = `fs03-live-<id>`, startedAt, endedAt); migration `20261127060741_live_sessions`. Course delete cascades (only possible without enrollments).
- Instructor routes (own published courses only; others get 404): list/schedule `/api/instructor/courses/:id/live-sessions`, `POST /api/instructor/live-sessions/:id/start|end`, `DELETE` (scheduled only). Transitions are compare-and-set; anything illegal is 409 `INVALID_STATE`. Ending deletes the room through the LiveKit server SDK first; if that fails the session stays LIVE (502) so ending can be retried; a room nobody joined counts as deleted.
- Students: `GET /api/learn/courses/:id/live-sessions` (enrolled, or the instructor/admin previewing) and `GET /api/learn/live-sessions` (dashboard): SCHEDULED and LIVE only; the room name is never sent.
- `POST /api/live-sessions/:id/token` (`livekit-server-sdk`, identity = user id, name = display name, TTL `LIVEKIT_TOKEN_TTL_SECONDS` default 600, `Cache-Control: no-store`): the course's instructor gets publish + publish data + subscribe + room admin; an enrolled student gets subscribe + publish data only (`canPublish: false`, so no camera or microphone). Only while LIVE. Everyone else, admins included, 403 `NOT_IN_CLASS`; before LIVE or after ENDED 403 `SESSION_NOT_LIVE` (also for the instructor). Without LiveKit settings the endpoint answers 503.
- New env: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (optional, in `.env.example`).

**Client:** `/live/:sessionId` (`@livekit/components-react` `VideoConference`: video grid, controls and built-in chat; students connect without audio/video); states for "not started", "cannot join", "ended" (room deleted), "left" and "disconnected" with Rejoin (fresh token each time); instructor "End class for everyone". Course page and dashboard list upcoming/live classes with a "Join live class" button when LIVE (refresh every 30 s). Instructor builder has a "Live classes" tab (schedule, start, end, cancel).

**Tests (local, real Postgres):** server **165 passing** (was 153; +12 in `live.test.ts`: transitions and 409s, failed room delete keeps LIVE, 404/403 for other instructors and students on the management routes, student visibility, token grants decoded from the signed JWT for both roles, 403 for non-enrolled / other instructor / admin, before LIVE and after ENDED, 401 and unknown id). Client **86 passing** (was 72; +14: join states, instructor vs student connection props, ended/left/lost/rejoin, end from the room, course page and dashboard lists, instructor panel). The room component is replaced by a stand-in in the client tests. Typecheck and client build pass.
- Status: **Implemented and tested locally; not yet deployed or tried against real LiveKit.**

**Deployment (2026-11-27)**
- Image `ghcr.io/jinxbuilds/nexvia-fs03-api:e312492cd8c9bc91f5e55c47f8a31246102ae8bb` (digest `sha256:b108d4d9…1912`) built locally and pushed by the user; an anonymous registry token fetched the manifest (200) and the digest equals the local build.
- `ca-fs03-api` (approved first): secrets `livekit-api-key`, `livekit-api-secret` (→ `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`), env `LIVEKIT_URL`, new image; revision `ca-fs03-api--0000005` Healthy, 100 % traffic; start-up applied migration `20261127060741_live_sessions` to Neon. The transcode job was not changed.
- **First production check failed 33/38:** ending a class returned 502. LiveKit answered `401 invalid token` to the server SDK (even `listRooms`), so the API key and secret first put in `.env` did not belong to the LiveKit project in `LIVEKIT_URL`. The user replaced them; the SDK then worked (`listRooms` ok, deleting a missing room → 404 `not_found`), the two secrets were refreshed on the app and the revision restarted (changing a secret alone does not restart a running revision). The 502 path itself behaved as designed (session stayed LIVE).
- Code fix found on the way: the missing-room check is now `status 404 or code not_found` on `ServerError` (`TwirpError` is only a deprecated alias of it in SDK 2.20), with a test (server 166 passing). The deployed image has the earlier check, which also matches `not_found`, so behaviour in production is the same; the fix ships with the next image.

**Production check (scripted, through https://nexvia-fs03.vercel.app) — 38 passed, 0 failed.** A script registered a test instructor, a second instructor, a student and an outsider, and used the seeded admin to approve a free course (`Live check … (temporary test)`).
- Scheduling: instructor 201; other instructor 404 and a student 403 on start; the enrolled student sees the session (no room name), an outsider gets 403.
- Tokens: before LIVE 403 `SESSION_NOT_LIVE` for instructor and student; while LIVE both issued with `Cache-Control: no-store`, the LiveKit project URL, signed with the LiveKit API secret (verified by the script), issuer = API key, identity = user id, name = display name, TTL ≤ 600 s; grants exactly as designed (instructor: publish, data, subscribe, room admin; student: data and subscribe only, `canPublish: false`).
- Refused: not-enrolled student, other instructor and admin → 403 `NOT_IN_CLASS` with no token; anonymous 401; unknown id 404.
- End: 200 through the **real LiveKit room deletion** (room never joined, so "not found" counts as deleted); a second end 409; both tokens afterwards 403; the ended session no longer listed.
- Left behind: two temporary courses, test accounts, and one session from the failed first run that is still LIVE (its test instructor's password was random, so it cannot be ended; it is visible only to that course's one enrolled test student).
- Not yet tested: a real browser join with video and chat (two-window test below).

### 2026-11-27 — Live classes: attendee list and join/leave notices (from the manual test)
- Found in the manual two-window test: students only watch and chat, so they have no video tile, and the instructor could not see who was in the class or who left.
- Instructor-only `ClassPresence` inside the room: "In class (n): names" from the LiveKit room's remote participants, and a short notice ("X joined the class" / "X left the class", 6 s) on `ParticipantConnected` / `ParticipantDisconnected`. Students do not get it. Client only; no server change.
- Tests: client **88 passing** (was 86; +2: list and notices follow joins and leaves, students do not see the list). Build passes. Status: **Completed and tested** (events faked in the automated tests; join/leave notices confirmed in the manual two-window test).
- Not done: the notices are in-page only (no browser or push notifications), and there is no list for students.

### 2026-11-27 — Live classes manual test; HLS browser check skipped; temporary course removed
- **Live classes, manual test in production** (instructor in one window, student in an incognito window, `https://nexvia-fs03.vercel.app`, merge `c545118`): both joined; the student saw the instructor's video; chat worked both ways; the instructor saw who joined and left (list and notices, added after the first run showed the gap); ending the class from the room ended it for the student. Status: **Live classes (brief milestone 5) — Completed and tested.** Still true: chat history is not stored; notices are in-page only.
- **Left behind by the live class checks (production):** the temporary courses "Live check … (temporary test)" and "Live demo … (temporary test)", their test accounts (`@example.test`), and one session stuck LIVE from the first failed check (its test instructor's password was random). They show in the platform figures only as free courses with no payments.
- **HLS browser check skipped (by decision).** Quality switching in production is marked: *verified via signed playlists/segments; not checked visually in a browser.* Local Chromium testing (ABR and manual switch) is unchanged.
- **Course "Transcode check (temporary)" deleted** from production (draft, 0 enrollments, owner a seeded instructor): `DELETE /api/instructor/courses/:id` → 204, then 404; no course with that title remains in the database. S3: its 24 objects (the original upload and 23 HLS files under one `videos/…` folder) all answered 200 to a HEAD before the delete and 403 after (S3 answers 403 for a missing key when the caller cannot list the bucket, so this is the expected "gone" signal; a bucket listing was not possible with the app's credentials). The transcode job image was not touched.

### 2026-11-27 — CI/CD: GitHub Actions test, build, push and deploy

- **Workflow:** `.github/workflows/fs03-ci.yml`, path-filtered to `FS-03/**`. Pull requests and pushes: `npm ci`, typecheck, server tests (Postgres 16 + Redis 7 service containers, FFmpeg installed), client tests, builds. Push to `main` after both pass: build the server image, push `ghcr.io/jinxbuilds/nexvia-fs03-api:<commit sha>` with `GITHUB_TOKEN`, `az containerapp update` on `ca-fs03-api` and `az containerapp job update` on `job-fs03-transcode`, then poll `/api/health`. Concurrency groups per project; the deploy group never cancels a running deploy. Vercel still deploys the frontend.
- **Azure login:** OIDC, no stored passwords. User-assigned managed identity `id-gh-deploy` (`rg-nexvia`) with one federated credential for this repo's `main` branch. Custom role `Nexvia Container App Deployer` (containerApps read/write, revisions read, jobs read/write, `managedEnvironments/join/action`; no `listSecrets`), assigned only on `ca-fs04-api`, `ca-fs03-api` and `job-fs03-transcode`. Repo secrets: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`. The identity and its role are shared by both projects' workflows.
- **ghcr:** the packages were first pushed by hand and were not linked to a repository, so `GITHUB_TOKEN` could not push. Fixed by giving `nexvia-internship` Write under each package's "Manage Actions access"; verified with `gh api user/packages/container/<package>`.
- **Problems found and fixed:**
  - First PR runs never started: `paths` and `paths-ignore` cannot be used on the same event. Fixed in `1d404d0` with a negated pattern in `paths` (documentation changes do not redeploy).
  - First `main` runs failed at Azure login (`AADSTS700213`): GitHub presents the subject with the owner and repository ids (`repo:jinxbuilds@<id>/nexvia-internship@<id>:ref:refs/heads/main`), not the plain form. The credential subject was updated to that value and the failed jobs re-run. The ids are stable across repository renames.
  - `listSecrets` was not needed by `az containerapp update`; the role was not widened.
- **Proof:** PR run (tests and builds, deploy skipped): https://github.com/jinxbuilds/nexvia-internship/actions/runs/45957390729. Merge of PR 1 into `main` (`fd6ef13`, merge commit); run attempt 2 after the credential fix: https://github.com/jinxbuilds/nexvia-internship/actions/runs/45958005067. The first attempt tested and pushed the image, then failed at Azure login (see above).
- **Result:** `ca-fs03-api` and `job-fs03-transcode` run `fd6ef135a76f334b24e54ae2fad345516e6823b7`; the image tag exists in ghcr; `/api/health` returns 200 after the deploy.
- **Status:** **Completed and tested.**

### 2026-11-27 — Submission documentation

- **Added:** `FS-03/README.md` (overview, feature table with these status labels, architecture and ER diagrams in Mermaid, stack and deviations, local setup, environment variable names, API overview, testing, performance numbers from this log, deployment, CI/CD with OIDC, role scoping and the run links above, known limitations); `FS-03/docs/openapi.yaml`; `FS-03/docs/test-results.md`; `FS-03/docs/presentation.md`; `FS-03/screenshots/`. At the repository root: `README.md` (index of both projects), `docs/reflection-template.md` (prompts only) and `tools/screenshots/` (capture script).
- **Checks:** all four test suites, typecheck and build re-run on 2026-11-27 (counts in `FS-03/docs/test-results.md`); both OpenAPI files pass `redocly lint` (valid, warnings only: missing operationIds and some 4XX responses); the Mermaid diagrams in both READMEs were parsed and rendered with Mermaid 11 in Edge.
- **OpenAPI scope:** full request and response schemas for the main resources, summary level (path, method, permission, common responses) for the rest, as stated at the top of the file.
- **Screenshots:** captured by `tools/screenshots/capture.mjs` against the **local** dev servers with the seeded demo data (not the production site), signed in through the real login form; the password is read from the git-ignored env file and never written down. The seed has no sales or reports, so those pages (revenue dashboard, sprint reports) were left out rather than shown empty. Production screenshots can be taken with `--production`.
- **Not done:** the reflection is left to the intern; the submission "Notes for Reviewer" text is kept out of the repository because it names demo accounts next to a password that is added by hand.
- **Status:** **Completed and tested** (documentation; claims checked against this log).

### 2026-11-28 — Admin controls: money consistency, payout ledger, course editing, platform revenue (branch `feat/fs03-admin-controls`)

- **Step 0 (read-only diagnosis, production):** the admin tile "Paid to instructors" was `sum(instructorShareCents)` of PAID payments, the same data the instructor page reads (filtered by `Payment.instructorId`). All 3 PAID payments (₹1,497.00 gross, ₹1,197.60 instructor share) belong to one leftover e2e test instructor, so the seeded demo instructors correctly showed zero. No data bug; the label claimed a payout that never happened.
- **Step 1 — money consistency:** both dashboards come from `revenueReport` over the same `Payment`/`Payout` rows; the admin tile is now "Instructor share (earned)". The instructor revenue page shows Earned, Pending, On hold, Paid out (earned = pending + held + paid, tested). Status: **Completed and tested.**
- **Step 2 — payout ledger:** new `Payout` table (one row per PAID payment: PENDING / HELD / PAID, reference, note, who and when). Rows are created idempotently when an order settles, before any read, and backfilled by the migration. Admin > Payouts: totals, per-instructor table, Hold / Release / Mark paid (reference required); PAID is final; server-side `ADMIN` checks (403 for instructors and students, 404 for unknown ids); audit entry per transition. The instructor's Paid out figure and payout history follow. UI and README state that this records manual payouts and no money moves through the app. Status: **Completed and tested** (`payouts.test.ts`: roles, idempotent creation, settlement hook, transitions, instructor and admin totals match).
- **Step 3 — admin course editing:** Admin > Courses (all statuses, search by title). Admin edits title, description, price, category on any course, published included; payments keep their own amounts, so a price change affects future purchases only (tested). Delete only when the course has no enrollments or payments, otherwise **archive** (`Course.archivedAt`: hidden from the catalog and checkout, students keep access). Confirm dialog states which. Every admin action writes an `AuditLog` row (before/after) in the same transaction. Status: **Completed and tested** (`admin-courses.test.ts`).
- **Step 4 — platform revenue:** totals (sales, platform fee, instructor share earned, payouts owed / on hold / paid out), gross and platform fee by month, top courses, all SQL aggregations with Chart.js; navigation links for Courses admin, Platform revenue, Payouts. Status: **Completed and tested** (client + API tests).
- **Bug found and fixed on the way:** `PATCH /instructor/courses/:id` re-applied the create defaults, so editing only the title reset the price to free and the level to BEGINNER. The update schema no longer carries defaults (regression test added).
- **Tests:** server 177 passing, client 91 passing, typecheck clean.
- **Migration `20261128033749_admin_controls`:** adds the `PayoutStatus` type, the `Payout` and `AuditLog` tables and `Course.archivedAt`, and inserts payout rows for existing PAID payments. It alters or drops nothing existing.
- **Not done:** no payout un-pay or correction (PAID is final), no restore of an archived course, payouts are not tied to a bank or any payment provider.

### 2026-11-28 — Admin controls deployed and checked in production

- **Deploy:** images built by CI from `0e09abd` (merge to `main`, fast-forward); `ca-fs03-api` revision `0000008` and `job-fs03-transcode` run it; the migration `20261128033749_admin_controls` had already been applied on first start of revision `0000007` (digest `sha256:584a31d1…`, deployed by hand first and kept as the rollback revision). Vercel serves the new client. The FS-03 client job failed once on `hlsPlayer.test.tsx` (unrelated, passed on re-run of the failed job); not investigated further.
- **Production check** (`scripts/prod-admin-check.mjs`, run by the user with their own credentials; 13/13 passed): the admin raised a published course's price (2999 → 3099 paise units as shown by the API) and the catalog showed it, then the price was reverted; the admin marked one PENDING payout PAID (id `ed3a5203-…`, reference `CHECK-<date>`) and a second action on it was refused (409); the instructor's Paid out rose and Pending fell by that amount, the history showed the reference, the revenue page and payout figures matched, the admin per-instructor row matched the instructor view, and earned = pending + held + paid.
- **Left in production:** one payout marked PAID with the reference `CHECK-<date>` and note "prod-admin-check" (PAID is final), plus the test-mode purchase made for it. No re-seed and no data deleted.
- **Status:** admin controls (steps 1–4) **Completed and tested** (local tests and production check).

### 2026-11-28 — Submission documentation updated for the admin controls

- **Tests re-run (local):** server **177 passed** (23 files), client **91 passed** (14 files); typecheck and build clean. FS-04 re-run the same day: server 213, client 68, unchanged.
- **Docs:** `FS-03/README.md` (feature rows, payout-ledger deviation, ER diagram with `Payout` and `AuditLog`, testing), `docs/test-results.md` (per-file tables, `payouts` and `admin-courses` suites, the 13/13 production check), `docs/openapi.yaml` (admin course management and payout routes, summary level; `redocly lint` valid), `docs/presentation.md`.
- **Screenshots:** retaken with `tools/screenshots` against the **local** dev servers (seeded data), now including the course builder, instructor earnings, Admin > Courses, Platform revenue and Payouts. For figures on those pages, two seeded students bought the seeded paid course locally through the app's checkout in Razorpay test mode, with the signature computed from the local test key (as the scripted production check does); no real money and no production data were involved. Production screenshots were not taken: signing in to the live site is left to the user (`node capture.mjs all --production`).
- **Status:** **Completed and tested** (documentation).
