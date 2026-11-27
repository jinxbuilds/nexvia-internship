# Nexvia Internship — Project Rules for Claude Code

Two internship projects in one repository, due **30 November 2026**.
The authoritative brief is `docs/PROJECT_BRIEF.md` (verbatim — never edit it).
This file records the decisions taken during planning. Follow it unless the user says otherwise.

## Repository layout

```
nexvia-internship/
├── CLAUDE.md                 ← this file
├── README.md                 ← index linking both projects (written at the end)
├── .gitignore  .gitattributes
├── .github/workflows/        ← fs04-ci.yml, fs03-ci.yml (path-filtered)
├── docs/PROJECT_BRIEF.md
├── FS-04/                    ← Multi-Tenant SaaS Project Management
│   ├── README.md  DEVELOPMENT_LOG.md  docker-compose.yml  .env.example
│   ├── docs/ (architecture.md, openapi.yaml, diagrams/, test-results.md, presentation.md)
│   ├── screenshots/
│   ├── server/   (Express + Prisma + BullMQ worker)
│   └── client/   (React + TS + Vite)
└── FS-03/                    ← Learning Management System with Live Classes
    └── (same layout)
```

The two projects are independent: no shared code, separate dependencies, env files, tests and deployments.

## Decisions (resolved conflicts in the brief)

Rule agreed with the user: **where the brief contradicts itself, choose the more convenient option and document the deviation in that project's README.**

| Topic | Decision |
|---|---|
| FS-04 backend | Brief lists Node.js/Express/Prisma/Vitest but milestones 2 and 5 say Django REST Framework and Celery. **Decision: Node.js + Express + Prisma.** "Permissions per role" = Express RBAC middleware; Celery's role = **BullMQ + Redis**. One language across both projects; Celery has no official Windows support. Document this in FS-04/README.md. |
| FS-03 backend | Node.js + Express + Prisma + BullMQ, exactly as the brief says. |
| Tests | Vitest (+ Supertest for API) in both projects, run against a real Postgres. |
| Video delivery (FS-03) | AWS S3 + CloudFront, as the brief says. AWS account is on the **Free plan** (no charges possible; expires 20 May 2027). |
| FS-04 attachments | S3 in the same AWS account. |
| Payments | **Razorpay in test mode** only (key ids must start `rzp_test_`). Stripe onboarding in India is invite-only, so Stripe cannot be used: FS-04 keeps a complete Stripe implementation behind the same billing interface (`BILLING_PROVIDER=stripe`, `sk_test_` keys only, tested with fixtures) but it is not demoed. FS-03 payments have not started; Stripe is unavailable there too. |
| Live classes (FS-03) | LiveKit Cloud, free Build plan, with chat. |
| Hosting (confirmed) | Frontends on **Vercel**, global (rewrite `/api/*` to the backend so cookies are first-party). Backends, workers and Redis (as a container) on **Azure Container Apps** in region **southeastasia** (Azure for Students credit; allowed regions: eastasia, koreacentral, centralindia, malaysiawest, southeastasia; hybrid: always-on during review window, then scale to zero). Postgres on **Neon** free (never expires) in AWS **ap-southeast-1** (Singapore). AWS S3 in **ap-southeast-2** (Sydney): the AWS account's project policy (SCP) restricts regional services to its home region, so S3 cannot be created in ap-southeast-1. CloudFront and IAM are global and allowed. Everything else stays in southeastasia / ap-southeast-1. |

## Tech stack (both projects)

- Node.js 26 LTS, TypeScript `strict`, ESM.
- Express 5, Zod validation, layered modules: `routes → controller → service → Prisma`. Central error handler, pino logging, helmet, rate-limit on auth routes.
- **Prisma 7, version pinned (do not use Prisma 8 RC).** Prisma 7 specifics:
  - driver adapter required: `@prisma/adapter-pg` + `pg`;
  - configuration in `prisma.config.ts`; `.env` is NOT auto-loaded (`import "dotenv/config"`);
  - `prisma.$use` middleware no longer exists → use **client extensions** (e.g. tenant scoping).
- PostgreSQL 16 (Docker locally). Redis 7 (Docker locally; BullMQ needs `maxmemory-policy noeviction`).
- Auth: email + password hashed with argon2; JWT in an httpOnly, Secure, SameSite=Lax cookie; role checks in middleware.
- Frontend: Vite + React + TypeScript, React Router, TanStack Query, React Hook Form + Zod, Tailwind.
- Seed data with `@faker-js/faker`.

## FS-04 specifics

- **Tenant isolation:** shared schema, `workspaceId` (the tenant id) on every tenant-owned table. Routes under `/api/w/:workspaceSlug/...`; middleware resolves membership and sets `req.ctx = { userId, workspaceId, role }`. All data access goes through a tenant-scoped Prisma extension. Composite unique `(workspaceId, id)` + compound FKs so cross-tenant references fail at DB level. Cross-tenant requests return **404**. A dedicated test suite calls every endpoint with another workspace's IDs.
- Roles: OWNER, ADMIN, MEMBER, VIEWER — one permission map in code.
- Models: User, Workspace, Membership, Invitation, Project, Board, Workflow, WorkflowStatus, WorkflowTransition, Issue (key like `PROJ-42`, fractional-index rank, story points), Sprint, Comment, Attachment, AuditLog (before/after JSON), Webhook, WebhookDelivery, Notification, Subscription (provider-neutral: `provider`, `providerCustomerId`, `providerSubscriptionId`), ProcessedBillingEvent.
- Kanban: dnd-kit, optimistic update with rollback, server validates moves against the workflow (409 on illegal move), audit entry written in the same transaction.
- Jobs (BullMQ): `notifications`, `webhooks` (HMAC-SHA256 signature, exponential backoff, 5 attempts, delivery log), `reports` (sprint report on sprint completion + scheduled).
- Billing: provider selected by `BILLING_PROVIDER` (default `razorpay`). Razorpay: subscription per workspace, Checkout (checkout.js) + server-side payment signature check, in-app "Cancel at end of billing cycle" (no customer portal), webhook verified over the raw body and idempotent by `x-razorpay-event-id`. Stripe (kept, not demoed): Checkout + Customer Portal. Plan limits enforced server-side (Free: 2 projects, 5 members; Pro: unlimited projects, 50 members), 402 `PLAN_LIMIT_REACHED`.

## FS-03 specifics

- Roles: STUDENT, INSTRUCTOR, ADMIN.
- Models: User, Course (DRAFT → PENDING_REVIEW → PUBLISHED, price), Section, Lesson (VIDEO/QUIZ/TEXT), VideoAsset (UPLOADED/PROCESSING/READY/FAILED), Enrollment, LessonProgress, Quiz, Question, Option, QuizAttempt, Certificate (verification code), LiveSession, ChatMessage, Payment (platform fee + instructor share).
- Video: browser → presigned S3 PUT → API marks uploaded → BullMQ `transcode` job → FFmpeg to HLS (H.264/AAC, 360p + 720p, 6 s segments, `-preset veryfast`) → S3 `hls/` → CloudFront → hls.js.
- Quiz correct answers never leave the server. Certificates generated by a job (pdf-lib) on 100 % completion; public `/verify/:code`.
- LiveKit tokens issued by the API per role (instructor publishes; enrolled students join + chat).
- Razorpay Checkout (test mode; Stripe is unavailable in India) → webhook creates Payment + Enrollment idempotently. The Razorpay test account is shared with FS-04: tag every FS-03 order with `notes.app = "fs03"`, and make the webhook answer 200 and log (without applying) any event whose entity lacks that tag, with a test. FS-04 likewise ignores anything not tied to its own subscriptions; Chart.js (react-chartjs-2) revenue dashboard from real aggregations.

## Feature priority

- **P0** = end-to-end demo works (auth, core CRUD, main workflow, tests, seed).
- **P1** = remaining brief milestones.
- **P2** = extras, only if time remains.
Full P0/P1/P2 lists per project are in each `DEVELOPMENT_LOG.md`.

## Working rules (from the user — mandatory)

1. Work **only** inside `C:\Zzzz\Projects\nexvia-internship`. Never touch other folders, global config, Git remotes or system settings without approval.
2. **Never push**, create remote repositories, deploy, or make anything public without explicit approval.
3. **Never commit secrets.** Real values live only in `.env` files (git-ignored); commit `.env.example` with placeholders. Never print secrets in output.
4. Explain and get approval before destructive commands or installing system-level software.
5. **Git discipline:** meaningful branches and commits for genuine, completed units of work. Never fabricate dates, authors or history; never amend/rewrite history without approval. Before every commit: show the full diff summary, check for secrets, debug statements, temp files and build artifacts, run tests, then **wait for the user's approval**.
6. **No fake functionality:** no dead buttons, placeholder API responses, hardcoded auth, or static data presented as real. If something is incomplete, label it clearly and document the limitation.
7. No AI branding or promotional comments in source code. Code must be readable and explainable by the user.
8. Preserve existing code and conventions; don't rewrite working code unnecessarily.
9. After every significant step: review the changed files, run the relevant tests, fix failures before moving on, and update that project's `DEVELOPMENT_LOG.md` using these status labels: **Completed and tested / Implemented, not tested / Partially implemented / Planned**.
10. Ask the user only when a decision materially affects architecture, cost, security, requirements or functionality. Otherwise proceed autonomously and report concisely.

## Windows notes

- The user is on Windows. Use LF line endings in the repo (`.gitattributes`: `* text=auto eol=lf`), especially for shell scripts and Dockerfiles.
- Postgres and Redis run via `docker compose`; don't assume native installs.
- npm scripts must work in PowerShell (use cross-platform tools such as `cross-env` / `rimraf` where needed).
