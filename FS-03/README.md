# FS-03 — Learning Management System with Live Classes

A course marketplace and learning platform. Instructors build courses (sections, video, quiz and text lessons), upload video that is transcoded to adaptive HLS, and run live classes with chat. An admin reviews courses before they are published. Students enrol (free) or buy (paid), watch with resume, take graded quizzes, earn a verifiable certificate, and join live classes. Revenue dashboards show instructors their sales and admins the platform totals.

| | |
|---|---|
| Live app | https://nexvia-fs03.vercel.app |
| API health | https://ca-fs03-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io/api/health |
| Status log | [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) (every claim below uses its labels) |
| Docs | [OpenAPI](docs/openapi.yaml) · [test results](docs/test-results.md) · [presentation outline](docs/presentation.md) |

Status labels used throughout: **Completed and tested** · **Implemented, not tested** · **Partially implemented** · **Planned**.

## Screenshots

Captured from a local run with the seeded demo data (`npm run db:seed`) by [`tools/screenshots`](../tools/screenshots), signed in through the login form as the seeded student, instructor and admin. Two test-mode purchases of the seeded paid course were made locally through the app's own checkout so the earnings, revenue and payout pages have figures; no real money is involved. The seeded courses have text and quiz lessons, so the player shows a text lesson. Names and text are generated demo data.

| | |
|---|---|
| ![Course catalog](screenshots/fs03-01-catalog.png) | ![Course page](screenshots/fs03-02-course.png) |
| Public catalog with search and filters | Course page: outline without lesson content |
| ![Course player](screenshots/fs03-03-player.png) | ![Course builder](screenshots/fs03-04-builder.png) |
| Student player with progress ticks per lesson | Instructor course builder with drag handles and video status |
| ![Instructor earnings](screenshots/fs03-05-earnings.png) | ![Admin courses](screenshots/fs03-06-admin-courses.png) |
| Instructor earnings: earned, pending, on hold, paid out | Admin > Courses: edit any course; delete, or archive once it has enrollments or payments |
| ![Platform revenue](screenshots/fs03-07-platform-revenue.png) | ![Payouts](screenshots/fs03-08-payouts.png) |
| Admin > Platform revenue from SQL aggregations | Admin > Payouts: the manual payout ledger (no real money moves) |

## Features

| Feature | Status |
|---|---|
| Auth: register (student or instructor), login, logout, session restore; roles STUDENT, INSTRUCTOR, ADMIN (admins come from the seed only) | Completed and tested |
| Instructor course builder: courses, sections, lessons (video, quiz, text), drag-and-drop reordering | Completed and tested |
| Course lifecycle DRAFT → PENDING_REVIEW → PUBLISHED (or REJECTED with a reason), readiness check before submitting | Completed and tested |
| Admin review: queue, full course view, approve, reject | Completed and tested |
| Public catalog: search, filters, sort, pagination, course page | Completed and tested |
| Free enrollment, lesson access control, progress, resume where you left off | Completed and tested |
| Quizzes: builder (single, multiple, true/false), server-side grading, correct answers never sent to students | Completed and tested |
| Video upload: browser → presigned S3 PUT → confirm step | Completed and tested (production since 2026-11-23) |
| Video processing: BullMQ `transcode` job, FFmpeg to HLS 360p + 720p, status UPLOADED → PROCESSING → READY / FAILED, retries | Completed and tested (production since 2026-11-24) |
| Signed HLS delivery through CloudFront | Completed and tested (production) |
| hls.js playback with quality menu | Completed and tested locally; in production verified through signed playlists and segments, **not checked visually in a browser** |
| Safari playback (through hls.js; older iOS falls back to MP4) | Implemented, not tested on a real device |
| Payments: Razorpay Checkout (test mode), webhook creates the payment and enrollment idempotently, 20 % platform fee | Completed and tested (production, including one real test-mode purchase) |
| Revenue dashboard (Chart.js) for instructors and admins from SQL aggregations | Completed and tested (production) |
| Admin > Courses: edit title, description, price and category of any course (published included); delete, or archive when it has enrollments or payments; audit log of every change | Completed and tested (production check 13/13, 2026-11-28) |
| Payout ledger: one payout row per paid sale (PENDING / HELD / PAID); Admin > Payouts with hold, release and mark paid (reference required, PAID is final); instructor earnings page (earned = pending + on hold + paid out). A record of payouts made outside the app: **no real money moves** | Completed and tested (production check 13/13, 2026-11-28) |
| Admin > Platform revenue: gross sales, platform fee, instructor share, payouts owed / on hold / paid out, by month and top courses | Completed and tested |
| Certificates: PDF generated by a job on 100 % completion, public verification page | Completed and tested (production) |
| Live classes: schedule, start, end, LiveKit video grid and chat, role-based tokens | Completed and tested (production, including a two-window manual test) |
| GitHub Actions CI/CD to Azure with OIDC | Completed and tested (2026-11-27) |
| Stripe payments (unavailable to the account in India; see deviations) | Not implemented |
| Persisted live-class chat history | Planned (see limitations) |
| Moving lessons between sections, free preview lessons, course thumbnails | Planned |

## Architecture

```mermaid
flowchart LR
  user([Browser]) --> vercel["Vercel<br/>React SPA"]
  vercel -- "/api/* rewrite<br/>(first-party cookie)" --> api["Azure Container Apps<br/>Express API<br/>southeastasia"]
  api --> neon[("Neon Postgres 16<br/>ap-southeast-1")]
  api --> redis[("Redis 7 container<br/>BullMQ, noeviction")]
  api -- "presigned PUT URL" --> user
  user -- "direct upload" --> s3[("AWS S3 ap-southeast-2<br/>videos/ hls/ certificates/")]
  api -- "starts job (managed identity)" --> job["Container Apps Job<br/>FFmpeg transcode worker"]
  job --> redis
  job --> s3
  s3 --> cf["CloudFront<br/>signed URLs"]
  cf -- "HLS" --> user
  api -- "join tokens" --> livekit["LiveKit Cloud<br/>video + chat"]
  user -- "WebRTC" --> livekit
  user -- "Checkout" --> razorpay["Razorpay<br/>test mode"]
  razorpay -- "signed webhook" --> api
  gh["GitHub Actions"] -- "OIDC, image from ghcr" --> api
```

Request path inside the API: `routes → controller → service → Prisma`, with Zod validation, a central error handler, pino logging, helmet, and a rate limit on auth routes.

**Video pipeline.** The instructor's browser asks the API for a presigned S3 PUT (Content-Type and Content-Length are signed), uploads straight to S3, then calls `complete`. The API checks the object's existence, size and magic bytes, marks it UPLOADED and queues a `transcode` job. A Container Apps Job (2 vCPU / 4 GiB, billed only while it runs) is started by the API through its managed identity, drains the queue, runs FFmpeg (H.264/AAC, 360p + 720p, 6 s segments, `-preset veryfast`), writes HLS files back to S3 and exits when idle. Students receive CloudFront URLs signed per asset folder.

**Access rules.** Instructors reach only their own courses (another instructor's ids return 404). Students reach a lesson only when enrolled (403 `NOT_ENROLLED`). Quiz correct answers never leave the server. LiveKit tokens are issued by the API: the course's instructor can publish and administer the room; an enrolled student can only subscribe and chat.

### Database (ER diagram)

Columns shown are the main ones; the full schema is in [`server/prisma/schema.prisma`](server/prisma/schema.prisma).

```mermaid
erDiagram
  User ||--o{ Course : teaches
  User ||--o{ Enrollment : has
  Course ||--o{ Enrollment : "enrolled in"
  Course ||--o{ Section : contains
  Section ||--o{ Lesson : contains
  Lesson ||--o| VideoAsset : "has video"
  Lesson ||--o| Quiz : "has quiz"
  Quiz ||--o{ Question : has
  Question ||--o{ Option : has
  Quiz ||--o{ QuizAttempt : "graded as"
  User ||--o{ QuizAttempt : takes
  User ||--o{ LessonProgress : tracks
  Lesson ||--o{ LessonProgress : "tracked by"
  User ||--o{ Payment : pays
  Course ||--o{ Payment : "sold as"
  User ||--o{ Certificate : earns
  Course ||--o{ Certificate : "certified by"
  Course ||--o{ LiveSession : hosts
  Payment ||--|| Payout : "owed as"
  User ||--o{ AuditLog : "acts in"

  User {
    uuid id PK
    string email UK
    string name
    enum role
    string passwordHash
  }
  Course {
    uuid id PK
    uuid instructorId FK
    string slug UK
    string title
    enum level
    int priceCents
    string currency
    enum status
    string rejectionReason
  }
  Section {
    uuid id PK
    uuid courseId FK
    string title
    int position
  }
  Lesson {
    uuid id PK
    uuid sectionId FK
    enum type
    string title
    int position
    string textContent
  }
  VideoAsset {
    uuid id PK
    uuid lessonId FK
    enum status
    string storageKey UK
    string hlsMasterKey
    json renditions
    string failureReason
  }
  Quiz {
    uuid id PK
    uuid lessonId FK
    int passingScore
  }
  Question {
    uuid id PK
    enum type
    string prompt
    int position
  }
  Option {
    uuid id PK
    string text
    boolean isCorrect
  }
  QuizAttempt {
    uuid id PK
    int score
    boolean passed
    json answers
  }
  Enrollment {
    uuid id PK
    uuid userId FK
    uuid courseId FK
    enum source
  }
  LessonProgress {
    uuid id PK
    datetime completedAt
    int videoPositionSeconds
  }
  Payment {
    uuid id PK
    string providerOrderId UK
    string providerPaymentId UK
    int amountCents
    int platformFeeCents
    int instructorShareCents
    enum status
  }
  Certificate {
    uuid id PK
    string code UK
    string studentName
    string courseTitle
    datetime issuedAt
    string storageKey
  }
  Payout {
    uuid id PK
    uuid paymentId FK
    uuid instructorId
    int amountCents
    enum status
    string reference
    datetime paidAt
  }
  AuditLog {
    uuid id PK
    uuid actorId FK
    string action
    string entity
    json before
    json after
  }
  LiveSession {
    uuid id PK
    uuid courseId FK
    string title
    datetime scheduledAt
    enum status
    string roomName UK
  }
```

`ProcessedPaymentEvent (eventId)` is a standalone table that makes payment webhooks idempotent.

## Tech stack

| Layer | Technology |
|---|---|
| Server | Node.js 26, TypeScript (strict, ESM), Express 5, Zod, pino, helmet, express-rate-limit |
| Data | PostgreSQL 16, Prisma **7.10.1 (pinned)** with `@prisma/adapter-pg` |
| Jobs and media | BullMQ on Redis 7, FFmpeg 8 (HLS), pdf-lib (certificates) |
| Delivery | AWS S3 (private bucket) + CloudFront with signed URLs, hls.js in the browser |
| Live | LiveKit Cloud (free Build plan), `livekit-server-sdk`, `@livekit/components-react` |
| Payments | Razorpay in test mode |
| Auth | argon2id, HS256 JWT in an httpOnly, Secure, SameSite=Lax cookie |
| Client | Vite, React, TypeScript, React Router, TanStack Query, React Hook Form + Zod, Tailwind, dnd-kit, Chart.js |
| Tests | Vitest + Supertest (server, real Postgres and Redis), Vitest + React Testing Library + MSW (client) |
| Hosting | Vercel (client), Azure Container Apps (API, Redis, transcode job), Neon (Postgres), AWS (S3, CloudFront), GitHub Container Registry |

## Deviations from the brief and documented decisions

- **Payments: Razorpay (test mode) instead of Stripe.** Stripe onboarding in India is invite-only, so a Stripe account could not be used. Razorpay Checkout runs in test mode (`rzp_test_` keys only; the server refuses a live key). Prices are in INR, stored in paise, minimum ₹1.00 (Razorpay's minimum order). The Razorpay test account is shared with FS-04, so every FS-03 order is tagged `notes.app = "fs03"` and the webhook answers 200 and ignores (with a log line) any event without that tag. Unlike FS-04, there is no Stripe code in this project.
- **Payment row created at checkout.** A `Payment` (status CREATED) exists from the moment the order is created and becomes PAID when settled, so the server can compare the paid amount with what it ordered and tie the order to one student and course. The checkout confirmation and both webhook events can race; settling is one conditional update plus an enrollment upsert, so it applies once. The fee split (20 %, rounded to the nearest paisa; the instructor gets the rest) is stored on the payment.
- **Video storage in AWS S3 + CloudFront, bucket in ap-southeast-2 (Sydney).** The AWS account's service control policy only allows regional services in its home region, so a Singapore bucket was refused. CloudFront and IAM are global. The app's IAM user is least-privilege (put/get/delete on `videos/*`, put/get on `certificates/*`; no list permission).
- **Transcoding runs as a Container Apps Job, started by the API.** An event-driven (KEDA) trigger could not reach the internal Redis, so the job is manually triggered: the API starts it (at most once per 30 s per replica) through its managed identity, which has a start-only role on that one job. Reconciliation at start-up and hourly re-queues lost work.
- **Extra statuses:** `VideoAsset` has `AWAITING_UPLOAD` (registered, no file yet) besides the brief's four; `Course` has `REJECTED` with a required reason.
- **Live-class chat uses LiveKit's built-in chat and is not stored.** The planned `ChatMessage` table was not created: history exists only while the room does. Persisting it would need the API to receive the messages.
- **Hosting: Azure Container Apps** (region southeastasia, Azure for Students credit) with Postgres on Neon and the frontend on Vercel, sharing the Container Apps environment and Redis with FS-04.
- **Payouts are a manual ledger, not a payment integration.** Razorpay test mode collects course payments only; instructor payouts would need Razorpay Route or a bank integration, which a test account cannot exercise. The admin pays outside the app (bank transfer, UPI) and records the reference; the app moves no money. Each paid sale creates its payout row idempotently when the order settles, and the migration backfilled rows for earlier sales. A price change applies to future purchases only, since each payment keeps its own amounts.
- **Other choices:** published courses stay editable without re-review (only PENDING_REVIEW locks content); only students enrol, while instructors and admins preview lessons without recording progress; quiz results show score and pass/fail only; certificates are generated by a BullMQ worker inside the API process rather than a separate job.

## Local setup

Prerequisites: Node.js 26, Docker Desktop (Postgres and Redis run in containers), Git; FFmpeg on the PATH only if you run the transcode worker or its test locally. Commands are for PowerShell.

```powershell
cd FS-03
node scripts/make-env.mjs          # creates .env from .env.example with generated local secrets; prints none
docker compose up -d               # Postgres 16 on 5434 (fs03_dev + fs03_test) and Redis 7 on 6381
cd server
npm ci
npm run db:deploy                  # applies the migrations to fs03_dev
npm run db:seed                    # 1 admin, 2 instructors, 8 students, 7 courses
npm run dev                        # API on http://localhost:4100
```

In a second terminal:

```powershell
cd FS-03/client
npm ci
npm run dev                        # http://localhost:5174, /api is proxied to :4100
```

To process uploaded videos, run `npm run worker` in `FS-03/server` (needs FFmpeg). With the default `STORAGE_DRIVER=local`, uploads go to `server/uploads/` (git-ignored) and play as the original MP4; with `s3` you also need the S3 and CloudFront variables below. Payments need your own Razorpay **test** keys, and live classes need a LiveKit project; the rest works without them. Set `SEED_VIDEO_PATH` to a local MP4 or WebM before seeding to attach a video to the seeded courses.

### Environment variables (names only)

| Variable | Purpose |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT`, `REDIS_PORT` | Local Docker containers |
| `NODE_ENV`, `PORT`, `LOG_LEVEL` | Runtime mode, API port, log level |
| `DATABASE_URL`, `TEST_DATABASE_URL`, `DIRECT_DATABASE_URL` | Dev, test and (production) direct database URLs |
| `REDIS_URL`, `QUEUE_PREFIX` | Queue connection and key prefix |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Session token signing and lifetime |
| `TRUST_PROXY_HOPS`, `DB_TRANSACTION_TIMEOUT_MS` | Proxy hops, Prisma transaction timeout |
| `STORAGE_DRIVER`, `UPLOADS_DIR`, `MAX_VIDEO_BYTES` | `local` or `s3` storage, local upload folder, size limit |
| `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 access (`s3` driver) |
| `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID`, `CLOUDFRONT_PRIVATE_KEY_BASE64` | Signed CloudFront URLs |
| `S3_UPLOAD_URL_TTL_SECONDS`, `CLOUDFRONT_URL_TTL_SECONDS`, `CERTIFICATE_URL_TTL_SECONDS` | URL lifetimes |
| `FFMPEG_PATH`, `FFPROBE_PATH`, `TRANSCODE_STUCK_AFTER_MS` | Transcoding tools and stuck-job threshold |
| `TRANSCODE_JOB_RESOURCE_ID` | Azure resource id of the transcode job the API starts (production); the managed-identity variables `IDENTITY_ENDPOINT` and `IDENTITY_HEADER` are injected by Container Apps |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `APP_BASE_URL` | Razorpay test mode and the public site URL |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_TOKEN_TTL_SECONDS` | LiveKit Cloud project and token lifetime |
| `SEED_USER_PASSWORD`, `SEED_VIDEO_PATH` | Seed: password for demo users, optional sample video |
| `VITE_API_BASE_URL` (client) | Leave empty; the client calls `/api` on its own origin |

`.env.example` holds placeholders only. Real values live in git-ignored `.env` files.

### Demo data

`npm run db:seed` creates the demo users (emails end in `@demo.test`, one shared password from `SEED_USER_PASSWORD`) and 7 courses: 4 published (one paid), 1 pending review, 1 rejected, 1 draft, with enrollments, progress and quiz attempts. The seed refuses to run with `NODE_ENV=production`. The production seed ran without a video, so seeded courses there have text and quiz lessons; videos uploaded by instructors play through CloudFront.

## API overview

All routes are under `/api`. Full detail in [docs/openapi.yaml](docs/openapi.yaml) (full schemas for auth, catalog, instructor courses and lessons, enrollment, payments and live sessions; summary-level for the rest). Errors are `{ "error": { "code", "message", "details"? } }`.

| Area | Routes |
|---|---|
| Auth | `POST /auth/register`, `/auth/login`, `/auth/logout`; `GET /auth/me`, `/auth/session` |
| Catalog | `GET /courses`, `/courses/categories`, `/courses/:slug`; `POST /courses/:id/enroll` |
| Payments | `POST /courses/:id/checkout`, `/courses/:id/checkout/confirm`; Razorpay webhook `POST /payments/webhook` |
| Instructor | `/instructor/courses[...]`, `/instructor/sections/...`, `/instructor/lessons/...` (CRUD, reorder, quiz), `POST /instructor/courses/:id/submit`, `/instructor/revenue` |
| Video | `POST /instructor/lessons/:id/video`, `/instructor/videos/:id/{complete,retry}`; playback `GET /lessons/:id/video`, `/lessons/:id/hls/...` |
| Learning | `GET /learn/enrollments`, `/learn/courses/:id`, `/lessons/:id`; `PUT /lessons/:id/progress`; `POST /lessons/:id/complete`; quiz `GET /lessons/:id/quiz`, `POST /lessons/:id/quiz/attempts` |
| Certificates | `GET /certificates/verify/:code` (public), `/certificates/:id/download`, `/learn/courses/:id/certificate` |
| Live | `/instructor/courses/:id/live-sessions`, `/instructor/live-sessions/:id/{start,end}`, `/learn/live-sessions`, `POST /live-sessions/:id/token` |
| Admin | `GET /admin/courses[/:id]`, `POST /admin/courses/:id/{approve,reject}`, `/admin/revenue`, `GET/PATCH/DELETE /admin/manage/courses[/:id]`, `GET /admin/payouts`, `POST /admin/payouts/:id/{hold,release,pay}` |
| Instructor payouts | `GET /instructor/payouts` (own history, read-only) |

Notable status codes: **402 `PAYMENT_REQUIRED`** (plain enroll on a paid course), **403 `NOT_ENROLLED`**, **403 `NOT_IN_CLASS`** and **`SESSION_NOT_LIVE`**, **404** for another instructor's resources, **409** for illegal state changes, **422 `COURSE_INCOMPLETE`** when submitting.

## Testing

```powershell
cd FS-03/server ; npm test         # needs `docker compose up -d`; the transcode test needs FFmpeg
cd FS-03/client ; npm test
```

Latest run (2026-11-28, local): **server 177 passed in 23 files; client 91 passed in 14 files**; typecheck and build clean. Per-file breakdown, and the production checks recorded in the log, are in [docs/test-results.md](docs/test-results.md). The same suites run in CI on every pull request.

What the security-relevant suites prove:

- **`quiz-leak`**: every student-facing response is scanned and contains no `isCorrect`; the test was verified to fail when the field is deliberately added.
- **`lesson-access`, `instructor-courses`, `review`**: only enrolled students, the owning instructor or an admin reach content; another instructor's ids return 404; concurrent admin decisions cannot both succeed.
- **`payments`**: valid, invalid, tampered and replayed payment signatures; webhook signature and body checks; idempotency across the confirmation and both webhook events; events from FS-04 on the shared Razorpay account are ignored; the fee split is exact for every amount from 100 to 5000.
- **`certificates`**: issued once at 100 % even under concurrent calls; owner-only download; public verification reveals only name, course, instructor and date.
- **`payouts`, `admin-courses`**: admin-only routes (403 for instructors and students); one payout per paid sale, created once; PAID is final; instructor and admin totals agree; an admin price edit is audited and leaves past payments unchanged; courses with enrollments or payments are archived, not deleted.
- **`live`**: token grants decoded from the signed JWT for instructor and student; admins, other instructors and non-enrolled students are refused.

Production was also checked by scripted runs through the Vercel URL: 25/25 (first deployment), 13/13 (S3 + CloudFront), 39/39 (payments, revenue, certificates), 38/38 (live classes) and 13/13 (admin controls), plus a real test-mode purchase and a two-window live class by hand.

## Performance numbers

All from the log. **Local** numbers were measured on 2026-11-21 (Docker Desktop on Windows 11, 16 CPUs, 8 GB for Docker); **production** transcoding numbers on 2026-11-24 (`job-fs03-transcode`, 2 vCPU / 4 GiB). They are single-run or small-sample measurements, not load tests; no API throughput or latency benchmark was run.

| Measure | Value |
|---|---|
| API image size (includes FFmpeg) | 974 MB (229 MB compressed export) |
| Container cold start to healthy `/api/health`, existing database (local) | median 2.32 s over 5 runs (2.27–2.45 s) |
| `prisma migrate deploy` alone (local) | median 1.49 s over 3 runs |
| Transcode of a 60 s, 720p, 10 MB clip, FFmpeg time | 24.3 s in production (about 24 s per minute of video, 0.40× real time); 5.6 s locally |
| Whole transcode job (download, probe, FFmpeg, upload) | 28.6 s in production; 6.0 s locally |
| Output size | 360p 6.6 MB, 720p 20.7 MB (10 segments each) |
| Job cold start (execution start to worker ready) | 21 s on the final production run (45.8 s on a node without the image cached) |
| Upload confirmed to READY, no manual step (production) | 48 s |

## Deployment

| Layer | Resource |
|---|---|
| Frontend | Vercel project `nexvia-fs03`, root `FS-03/client`; `vercel.json` rewrites `/api/*` to the API so the session cookie is first-party |
| API | Azure Container App `ca-fs03-api` (0.5 vCPU / 1 GiB, 1–2 replicas) in `rg-nexvia`, environment `cae-nexvia`, southeastasia; image `ghcr.io/jinxbuilds/nexvia-fs03-api:<git sha>` |
| Transcoding | Container Apps Job `job-fs03-transcode` (manual trigger, 2 vCPU / 4 GiB), started by the API's managed identity; custom role limited to `jobs/start/action` on that job |
| Queue | Redis 7 container app `ca-redis` (internal TCP, `noeviction`, no persistence), shared with FS-04 under a different key prefix |
| Database | Neon free, AWS ap-southeast-1, its own endpoint |
| Media | S3 bucket in ap-southeast-2 (private, Block Public Access, SSE-S3), CloudFront distribution with Origin Access Control and a trusted key group |
| Live | LiveKit Cloud free Build plan |
| Budget | `budget-nexvia-20`, $20/month with alerts at 80 % and 100 % |

Secret values live only in git-ignored `.env.production.local` and Container App secrets. The full resource tables, probes and operational notes are in [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md#deployment).

## CI/CD

**Completed and tested** (2026-11-27). Workflow: [`.github/workflows/fs03-ci.yml`](../.github/workflows/fs03-ci.yml), path-filtered to `FS-03/**` (documentation-only changes do not redeploy; the filter excludes `FS-03/**/*.md` with a negated pattern, because `paths` and `paths-ignore` cannot be combined on one event).

| Job | Runs on | What it does |
|---|---|---|
| `server` | pull requests and pushes | `npm ci`, typecheck, tests against Postgres 16 and Redis 7 service containers with FFmpeg installed, build |
| `client` | pull requests and pushes | `npm ci`, typecheck, tests, build |
| `deploy` | push to `main` only, after both pass | build the server image, push `ghcr.io/jinxbuilds/nexvia-fs03-api:<commit sha>` with `GITHUB_TOKEN`, `az containerapp update` on `ca-fs03-api` and `az containerapp job update` on `job-fs03-transcode`, then poll `/api/health` |

Concurrency groups are per project, and the deploy group never cancels a running deploy. Vercel deploys the frontend separately.

**Azure login uses OIDC, with no stored Azure password.** `azure/login` exchanges GitHub's short-lived token for an Azure token through a federated credential on the user-assigned managed identity `id-gh-deploy` (resource group `rg-nexvia`). The credential trusts one subject only: this repository's `main` branch. The three repository secrets (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`) are identifiers, not credentials.

**The identity has a deliberately narrow role.** The custom role `Nexvia Container App Deployer` allows container app read/write, revision read, job read/write and `managedEnvironments/join/action`, and **not** `listSecrets`. It is assigned only on `ca-fs04-api`, `ca-fs03-api` and `job-fs03-transcode`, not on the subscription or resource group. The workflow's default token permission is `contents: read`; `packages: write` and `id-token: write` are granted to the deploy job only. The identity and role are shared by both projects' workflows.

Problems found and fixed while bringing it up (details in the log):

- First pull-request runs never started because `paths` and `paths-ignore` were combined; fixed with a negated pattern in `paths`.
- The first `main` run failed at Azure login (`AADSTS700213`): GitHub presents the subject with the owner and repository ids (`repo:<owner>@<id>/<repo>@<id>:ref:refs/heads/main`), not the plain form. The federated credential was updated and the jobs re-run.
- The container registry packages had been pushed by hand and were not linked to the repository, so `GITHUB_TOKEN` could not push; fixed by granting the repository Write under each package's Actions access.

Run links (from the log):

- Pull request run (tests and builds, deploy skipped): https://github.com/jinxbuilds/nexvia-internship/actions/runs/45957390729
- Merge of pull request 1 into `main` (`fd6ef13`), run attempt 2 after the credential fix: https://github.com/jinxbuilds/nexvia-internship/actions/runs/45958005067. The first attempt tested and pushed the image, then failed at Azure login (above).
- Result: `ca-fs03-api` and `job-fs03-transcode` ran `fd6ef135a76f334b24e54ae2fad345516e6823b7`, the image tag exists in ghcr, and `/api/health` returned 200 after the deploy.

## Known limitations

- **Admin course archive/delete failed in the 29 Nov smoke test** from the browser used for testing (create and edit worked; earlier production checks passed); not yet diagnosed, see [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md#known-issues).
- **Payouts are a manual ledger.** The admin pays instructors outside the app and records the reference under Admin > Payouts; the app does not send or move any money, and a PAID payout cannot be reversed. "Earned" means the instructor's share of paid sales, not money already paid.
- **Live-class chat is not stored**, and the notices for joins and leaves are in-page only. A student whose token has expired can stay connected until they leave. The automated client tests do not connect to real LiveKit; the connection was verified by hand.
- **HLS quality switching was not checked visually in production**, and Safari/iOS playback is not tested on a device.
- **The Razorpay Checkout window is mocked in automated tests**; one real test-mode purchase was made by hand. Failed-payment and closed-window paths were not exercised in a browser.
- **Redis has no persistence**: a restart loses queued jobs; reconciliation (start-up and hourly) re-queues work from the database. A duplicate job execution is possible and harmless (it finds nothing to do and exits).
- **A failed transcode-job start can wait up to an hour** before reconciliation starts it again (a shorter timer is planned).
- **Test data remains in production**: temporary courses, `@example.test` accounts and payments from the scripted checks (there is no account deletion). They show in the platform revenue figures.
- **Seeded production courses have no video**, and seeded lesson durations are made up.
- **`npm audit`** reports 3 high findings in one chain under the `prisma` CLI (a ReDoS in `effect`); the API never loads it, and the suggested fix would downgrade to Prisma 6, which conflicts with the pinned Prisma 7.
- **Runtime image is 974 MB** (about 250 MB Prisma CLI, 180 MB FFmpeg). The client bundle is about 720 kB in one chunk.
- **`vercel.json` hardcodes the API host**; recreate the Container App under another name and it must be updated.
- `JWT_SECRET` is required by the transcode worker's environment schema although it never signs a token (a split of the schema is planned).

More detail on each is in [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md).
