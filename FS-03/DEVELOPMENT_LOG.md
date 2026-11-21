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

### P1 — remaining brief milestones

| Feature | Status |
|---|---|
| S3 storage driver (presigned PUT) + CloudFront delivery | Planned |
| BullMQ `transcode` job: FFmpeg → HLS 360p/720p, VideoAsset PROCESSING → READY / FAILED, hls.js playback | Planned |
| Stripe Checkout (test mode) → webhook creates Payment + Enrollment idempotently; platform fee / instructor share | Planned |
| Certificates (pdf-lib job on 100 % completion) + public `/verify/:code` | Planned |
| Live classes: LiveKit tokens per role, LiveSession, chat (ChatMessage) | Planned |
| Revenue dashboard (Chart.js) from real aggregations | Planned |
| Frontend (Vite + React + TS) | Planned |
| Dockerfiles + GitHub Actions (test + deploy) | Planned |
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

## Pending

- Verify clean `npm ci` (with npm 11's skipped install scripts) inside Docker and CI.

## Known limitations (P0)

- Video is served as the original uploaded file from the API (no HLS, no CDN). Duration is entered by the instructor (no probing without FFmpeg).
- Paid courses cannot be enrolled in yet (402).
- No frontend yet.

---

## Log

### 2026-11-21 — P0 backend

- Scaffolded FS-03 (compose, env, init SQL, `make-env.mjs`), server package with the same pinned versions as FS-04.
- Schema + initial migration; auth; instructor course/section/lesson management with reordering; submit and admin review; public catalog; free enrollment; lesson access control; local-disk storage with Range streaming; quiz builder, student view and grading; progress.
- Tests: 64 passing (auth, instructor ownership and roles, review, catalog and enrollment, lesson access, video upload/Range, quiz leak, grading, progress). `npm run typecheck` and `npm run build` clean.
- Seed run against `fs03_dev` (with and without `SEED_VIDEO_PATH`); dev server smoke-checked (`/api/health`, catalog, categories, anonymous lesson → 401).
- npm 11 printed "install scripts not yet covered by allowScripts" for argon2, prisma, @prisma/engines and esbuild; checked that argon2 hashing, `prisma generate`/`migrate` and tsx all work without them.
