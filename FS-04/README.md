# FS-04 — Multi-Tenant SaaS Project Management

A Jira-style project management platform where every customer is a **workspace** (tenant). Teams plan work on Kanban boards and in sprints, discuss issues, attach files, receive notifications and signed webhooks, read sprint reports, and pay for a Pro plan. Roles (OWNER, ADMIN, MEMBER, VIEWER) decide what each person can do, and one workspace can never see another's data.

| | |
|---|---|
| Live app | https://nexvia-fs04-jinx.vercel.app |
| API health | https://ca-fs04-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io/api/health |
| Status log | [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md) (every claim below uses its labels) |
| Docs | [OpenAPI](docs/openapi.yaml) · [test results](docs/test-results.md) · [presentation outline](docs/presentation.md) |

Status labels used throughout: **Completed and tested** · **Implemented, not tested** · **Partially implemented** · **Planned**.

## Screenshots

Captured from a local run with the seeded demo data (`npm run db:seed`), signed in as the `acme-demo` OWNER, by [`tools/screenshots`](../tools/screenshots). The numbers and names are generated demo data.

| | |
|---|---|
| ![Projects](screenshots/fs04-01-projects.png) | ![Kanban board](screenshots/fs04-02-board.png) |
| Projects of the workspace | Kanban board: columns from the workflow |
| ![Backlog and sprints](screenshots/fs04-03-backlog.png) | ![Workflow editor](screenshots/fs04-04-workflow.png) |
| Backlog and sprints: one active sprint, one planned | Workflow editor: statuses and the allowed-transition matrix |
| ![Webhooks](screenshots/fs04-05-webhooks.png) | ![Billing](screenshots/fs04-06-billing.png) |
| Webhook endpoints (none configured in the demo data) | Billing: the demo workspace is over the Free limit on purpose |
| ![Audit log](screenshots/fs04-07-audit.png) | |
| Audit log with before/after entries | |

## Features

| Feature | Status |
|---|---|
| Auth: register, login, logout, session restore (argon2id, JWT in an httpOnly cookie, rate limited) | Completed and tested |
| Workspaces, members, four roles, single permission map, role-aware UI | Completed and tested |
| Tenant isolation (middleware + tenant-scoped Prisma extension + compound foreign keys) | Completed and tested |
| Projects, boards (Kanban / Scrum), issues with keys (`PROJ-42`), fractional-index ranking | Completed and tested |
| Kanban drag and drop (dnd-kit): optimistic update, rollback, workflow check (409 on an illegal move), audit entry in the same transaction | Completed and tested |
| Custom workflows: statuses, transition matrix, delete-with-move (OWNER/ADMIN) | Completed and tested |
| Sprints: create, start (one active per project), complete with carry-over, backlog | Completed and tested |
| Comments (sanitised Markdown, edit marker, pagination) | Completed and tested |
| Attachments (S3 presigned upload and download, confirm step, 10 MB limit) | Completed and tested (production since 2026-11-23) |
| Audit log with before/after JSON (OWNER/ADMIN) | Completed and tested |
| Webhooks (HMAC-SHA256, 5 attempts with exponential backoff, delivery log, SSRF guard, encrypted secrets) | Completed and tested (production since 2026-11-24) |
| Background jobs (BullMQ): in-app notifications, sprint reports + CSV, weekly summary, hourly maintenance, transactional outbox | Completed and tested (production since 2026-11-24) |
| Billing in test mode (Razorpay) with server-side plan limits | Completed and tested (production since 2026-11-27) |
| Billing through Stripe (same interface, `BILLING_PROVIDER=stripe`) | Implemented and tested with fixtures; not demoed |
| GitHub Actions CI/CD to Azure with OIDC | Completed and tested (2026-11-27) |
| Email invitations (the `Invitation` flow); members are added by email if already registered | Planned |
| Email notifications (notifications are in-app only) | Planned |
| Real-time board updates, cross-project search, burndown chart | Planned |

## Architecture

```mermaid
flowchart LR
  user([Browser]) --> vercel["Vercel<br/>React SPA"]
  vercel -- "/api/* rewrite<br/>(first-party cookie)" --> api["Azure Container Apps<br/>Express API + BullMQ workers<br/>southeastasia"]
  api --> neon[("Neon Postgres 16<br/>ap-southeast-1")]
  api --> redis[("Redis 7 container<br/>queues, noeviction")]
  api --> s3[("AWS S3<br/>ap-southeast-2<br/>attachments")]
  api --> razorpay["Razorpay<br/>test mode"]
  razorpay -- "signed webhook" --> api
  api -- "HMAC-signed webhooks" --> hooks(["Customer endpoints"])
  gh["GitHub Actions"] -- "OIDC, image from ghcr" --> api
```

Request path inside the API: `routes → controller → service → tenant-scoped Prisma client`. Workspace routes live under `/api/w/:workspaceSlug/...`; middleware resolves the caller's membership and sets `req.ctx = { userId, workspaceId, role }`. Each route declares its permission as data, so the cross-tenant test suite can enumerate every route.

**Tenant isolation, three layers:**
1. `loadWorkspace` returns **404** to a non-member.
2. Every query goes through `tenantClient(prisma, workspaceId)`, which adds `workspaceId` to every `where` and refuses writes into another workspace.
3. Compound foreign keys `(workspaceId, xId) → (workspaceId, id)` make the database reject cross-workspace links even if code bypassed the extension.

**Events and jobs.** A service writes a `DomainEvent` row in the same transaction as the change and its audit entry, then enqueues BullMQ jobs after commit. If Redis is down the request still succeeds and the event waits in the table. Queues: `notifications`, `webhooks`, `reports`, `maintenance`.

### Database (ER diagram)

Tenant-owned tables carry `workspaceId`; relations to them are compound foreign keys. Columns shown are the main ones; the full schema is in [`server/prisma/schema.prisma`](server/prisma/schema.prisma).

```mermaid
erDiagram
  User ||--o{ Membership : has
  Workspace ||--o{ Membership : has
  Workspace ||--o{ Project : owns
  Workspace ||--o| Subscription : "billed by"
  Project ||--|| Workflow : has
  Workflow ||--o{ WorkflowStatus : has
  Workflow ||--o{ WorkflowTransition : allows
  WorkflowStatus ||--o{ WorkflowTransition : "from / to"
  Project ||--o{ Board : has
  Project ||--o{ Sprint : plans
  Project ||--o{ Issue : contains
  WorkflowStatus ||--o{ Issue : "current status"
  Sprint ||--o{ Issue : groups
  Sprint ||--o| SprintReport : "summarised by"
  Membership ||--o{ Issue : "assigned to"
  User ||--o{ Issue : reports
  Issue ||--o{ Comment : has
  Issue ||--o{ Attachment : has
  User ||--o{ Comment : writes
  Workspace ||--o{ AuditLog : records
  Workspace ||--o{ DomainEvent : emits
  Workspace ||--o{ Notification : sends
  Membership ||--o{ Notification : receives
  Workspace ||--o{ Webhook : configures
  Webhook ||--o{ WebhookDelivery : logs
  Workspace ||--o{ WorkspaceSummary : weekly

  User {
    uuid id PK
    string email UK
    string name
    string passwordHash
  }
  Workspace {
    uuid id PK
    string name
    string slug UK
  }
  Membership {
    uuid id PK
    uuid workspaceId FK
    uuid userId FK
    enum role
  }
  Project {
    uuid id PK
    uuid workspaceId FK
    string key
    string name
    int issueCounter
  }
  Workflow {
    uuid id PK
    uuid workspaceId FK
    uuid projectId FK
  }
  WorkflowStatus {
    uuid id PK
    string name
    enum category
    int position
  }
  WorkflowTransition {
    uuid fromStatusId FK
    uuid toStatusId FK
  }
  Board {
    uuid id PK
    string name
    enum kind
  }
  Sprint {
    uuid id PK
    string name
    enum state
    int committedPoints
  }
  Issue {
    uuid id PK
    string key
    string title
    enum type
    enum priority
    int storyPoints
    string rank
    uuid statusId FK
    uuid sprintId FK
    uuid assigneeId FK
  }
  Comment {
    uuid id PK
    uuid authorId FK
    string body
    datetime editedAt
  }
  Attachment {
    uuid id PK
    string fileName
    int sizeBytes
    string storageKey UK
    enum status
  }
  AuditLog {
    uuid id PK
    string entityType
    string action
    json before
    json after
  }
  DomainEvent {
    uuid id PK
    string type
    json payload
    datetime dispatchedAt
  }
  Notification {
    uuid id PK
    enum type
    datetime readAt
  }
  Webhook {
    uuid id PK
    string url
    string_array events
    boolean enabled
  }
  WebhookDelivery {
    uuid id PK
    enum status
    int attempts
    int responseStatus
  }
  SprintReport {
    uuid id PK
    int completedPoints
    int carriedOverPoints
    json issues
  }
  WorkspaceSummary {
    uuid id PK
    int issuesCreated
    int issuesCompleted
  }
  Subscription {
    uuid id PK
    enum provider
    enum plan
    string providerCustomerId
    string providerSubscriptionId
  }
```

`ProcessedBillingEvent (provider, eventId)` is a standalone table that makes billing webhooks idempotent.

## Tech stack

| Layer | Technology |
|---|---|
| Server | Node.js 26, TypeScript (strict, ESM), Express 5, Zod, pino, helmet, express-rate-limit |
| Data | PostgreSQL 16, Prisma **7.10.1 (pinned)** with `@prisma/adapter-pg`, Prisma client extensions for tenant scoping |
| Jobs | BullMQ on Redis 7 |
| Auth | argon2id, HS256 JWT in an httpOnly, Secure, SameSite=Lax cookie |
| Client | Vite, React 19, TypeScript, React Router, TanStack Query, React Hook Form + Zod, Tailwind 4, dnd-kit |
| Tests | Vitest + Supertest (server, real Postgres), Vitest + React Testing Library + MSW (client) |
| Hosting | Vercel (client), Azure Container Apps (API, workers, Redis), Neon (Postgres), AWS S3 (attachments), GitHub Container Registry (images) |

## Deviations from the brief

The brief contradicts itself in places; where it did, the more convenient option was chosen and is documented here.

### Backend: Node.js instead of Django REST Framework and Celery

The brief lists Node.js, Express, Prisma and Vitest, but milestones 2 and 5 mention Django REST Framework and Celery. This project uses **Node.js + Express + Prisma** throughout:

- "Permissions per role" is an Express RBAC middleware with one permission map.
- Celery's role (background jobs) is taken by **BullMQ + Redis**.

This keeps one language across both internship projects. Celery also has no official Windows support.

### Payments: Razorpay (test mode) instead of Stripe

Milestone 6 asks for Stripe Billing in test mode. **Stripe onboarding in India is invite-only**, so a Stripe account could not be used. Billing therefore runs on **Razorpay in test mode**:

- Plans: Free (2 projects, 5 members) and Pro at ₹999/month (unlimited projects, 50 members).
- Razorpay Checkout opens from the Billing page, and the server verifies the payment signature.
- Webhooks are verified over the raw request body and applied once per event id.
- Razorpay has no hosted customer portal, so the OWNER cancels in the app with "Cancel at end of billing cycle".
- Only test keys (`rzp_test_…`) are accepted; the server refuses to start with a live key.

The **Stripe implementation** (Checkout, Customer Portal, signed webhooks) is kept behind the same billing interface and can be selected with `BILLING_PROVIDER=stripe`. It has its own tests using fixture data, but it is **not used in the demo**.

### Hosting: Azure Container Apps, with S3 in Sydney

The API, workers and Redis run on **Azure Container Apps** (region southeastasia, Azure for Students credit); Postgres is on Neon (Singapore); frontends are on Vercel. Attachments live in **AWS S3 in ap-southeast-2 (Sydney)**: the AWS account's service control policy only allows regional services in its home region, so a bucket in Singapore was refused. S3 access is least-privilege (one IAM user, private bucket, presigned URLs).

### Other documented decisions

- **Workers run inside the API container** (`JOBS_ENABLED=true`) rather than as a separate app, to stay within the student credit. `JOBS_ENABLED=false` makes a process producer-only.
- **Members are added by email** if they already have an account; the invitation email flow is not built.
- **Notifications are in-app only** (no email).
- **Plan limits after a downgrade:** when a workspace returns to Free, nothing is deleted and existing projects and members stay usable. New projects or members above the Free limit are refused with HTTP 402 `PLAN_LIMIT_REACHED` until the workspace is back under the limit or upgrades again.
- **Deleting a workflow status** moves its issues to a status the admin picks, without checking transitions; the audit entry records the count and target.

## Local setup

Prerequisites: Node.js 26, Docker Desktop (Postgres and Redis run in containers), Git. Commands are for PowerShell.

```powershell
cd FS-04
Copy-Item .env.example .env        # then edit the placeholder values (see below)
docker compose up -d               # Postgres 16 on 5433 (fs04_dev + fs04_test) and Redis 7 on 6380
cd server
npm ci
npm run db:deploy                  # applies the migrations to fs04_dev
npm run db:seed                    # two demo workspaces, 9 users, 120 issues
npm run dev                        # API on http://localhost:4000
```

In a second terminal:

```powershell
cd FS-04/client
npm ci
npm run dev                        # http://localhost:5173, /api is proxied to :4000
```

Before the first run, edit `FS-04/.env`: set `POSTGRES_PASSWORD` (and the same password inside both database URLs), a `JWT_SECRET` of at least 32 random characters, `WEBHOOK_SECRET_KEY` (32 random bytes, base64) and `SEED_USER_PASSWORD` (the password given to every seeded user). The file explains how to generate each. Attachments use local disk by default (`STORAGE_DRIVER=local`); billing needs your own Razorpay **test** keys, and everything else works without them.

### Environment variables (names only)

| Variable | Purpose |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT`, `REDIS_PORT` | Local Docker containers |
| `NODE_ENV`, `PORT`, `LOG_LEVEL` | Runtime mode, API port, log level |
| `DATABASE_URL`, `TEST_DATABASE_URL` | Dev and test databases (the suite refuses to run if they are equal) |
| `DIRECT_DATABASE_URL` | Direct (non-pooled) URL used by migrations in production |
| `REDIS_URL`, `QUEUE_PREFIX`, `JOBS_ENABLED` | Queue connection, key prefix, whether this process runs workers |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Session token signing and lifetime |
| `TRUST_PROXY_HOPS` | Proxies in front of the API (1 locally, 2 behind Vercel + Azure) |
| `DB_TRANSACTION_TIMEOUT_MS` | Prisma interactive transaction timeout |
| `WEBHOOK_SECRET_KEY`, `WEBHOOK_BACKOFF_MS`, `WEBHOOK_TIMEOUT_MS` | Webhook secret encryption, retry delay, request timeout |
| `STORAGE_DRIVER`, `UPLOADS_DIR` | `local` or `s3` attachment storage |
| `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 access (when `STORAGE_DRIVER=s3`) |
| `S3_UPLOAD_URL_TTL_SECONDS`, `S3_DOWNLOAD_URL_TTL_SECONDS` | Presigned URL lifetimes |
| `BILLING_PROVIDER` | `razorpay` (default) or `stripe` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay test mode |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_BASE_URL` | Stripe test mode (only with `BILLING_PROVIDER=stripe`) |
| `SEED_USER_PASSWORD` | Password for seeded demo users |
| `VITE_API_BASE_URL` (client) | Leave empty; the client calls `/api` on its own origin |

`.env.example` holds placeholders only. Real values live in git-ignored `.env` files.

### Demo data

`npm run db:seed` (in `server/`) creates two demo workspaces.

**`acme-demo` is intentionally over the Free plan limit** to demonstrate enforcement. It has 6 members (limit 5) and 2 projects (limit 2), so adding a member or a third project is refused with an upgrade hint.

To try creating a project, do one of these:

- Upgrade `acme-demo` to Pro as its OWNER on the Billing page. Pay with Razorpay's test card for subscriptions, **4718 6091 0820 4366**: use any future expiry date and any CVV, then choose *Success* on the test bank page. No real payment is taken.
- Create a new workspace. It starts empty on the Free plan.

## API overview

All routes are under `/api`. Full detail in [docs/openapi.yaml](docs/openapi.yaml) (full schemas for auth, workspaces, projects, issues, sprints and billing; summary-level for the rest). Errors are `{ "error": { "code", "message", "details"? } }`.

| Area | Routes |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `GET /auth/session` |
| Workspaces | `GET/POST /workspaces`; `GET/PATCH/DELETE /w/:slug` |
| Members | `GET/POST /w/:slug/members`, `PATCH/DELETE /w/:slug/members/:userId` |
| Projects, boards, workflow | `/w/:slug/projects`, `/projects/:id/boards`, `/boards/:id`, `/projects/:id/workflow[...]`, `/workflow-statuses/:id` |
| Issues | `/w/:slug/projects/:id/issues`, `/issues/:id`, `POST /issues/:id/move`, `POST /issues/:id/sprint` |
| Sprints | `/w/:slug/projects/:id/sprints`, `/sprints/:id`, `POST /sprints/:id/start`, `POST /sprints/:id/complete` |
| Comments, attachments | `/issues/:id/comments`, `/comments/:id`, `/issues/:id/attachments`, `/attachments/:id/{confirm,download,content}` |
| Notifications, reports, audit | `/notifications[...]`, `/reports/sprints[...]`, `/reports/weekly`, `/audit-log` |
| Webhooks | `/webhooks[...]` (CRUD, `rotate-secret`, `test`, `deliveries`) |
| Billing | `/billing`, `/billing/checkout`, `/billing/checkout/confirm`, `/billing/cancel`, `/billing/portal`; provider webhook at `/billing/webhook` |

(Workspace routes are prefixed with `/w/:slug`.) Notable status codes: **404** for another workspace's ids, **409 `ILLEGAL_TRANSITION`** for a move the workflow forbids, **402 `PLAN_LIMIT_REACHED`**, **403** for a role without the permission.

## Testing

```powershell
cd FS-04/server ; npm test         # needs `docker compose up -d` (real Postgres fs04_test and Redis)
cd FS-04/client ; npm test
```

Latest run (2026-11-28, local): **server 213 passed in 18 files; client 68 passed in 10 files**; typecheck and build clean. Per-file breakdown, and the production checks recorded in the log, are in [docs/test-results.md](docs/test-results.md). The same suites run in CI on every pull request.

What the security-relevant suites prove:

- **`tenant-isolation`**: two workspaces are populated through the API. A user who owns only workspace A then calls **every workspace route** with B's slug (404), with A's slug and B's ids (404) and with B's ids inside request bodies (404), and B's data must be unchanged afterwards. A guard test fails if a route is added without being listed. Further tests cover the tenant-scoped client and the compound foreign keys at database level.
- **`rbac`**: the permission map, and an HTTP matrix of four roles against the main actions.
- **`webhooks` and `ssrf`**: HMAC signature over `timestamp.body`, retries and backoff, auto-disable, and refusal of private, loopback, link-local and metadata addresses (including DNS-rebinding and redirects).
- **`billing`**: payment signature check, raw-body webhook verification, idempotency by event id, plan limits (402), and that events belonging to FS-03 on the shared Razorpay account are ignored.
- **`attachments`**: presigned URL shape (signed headers, expiry), size and content-type checks, uploader-only PUT, cleanup on delete.

Production was also checked by scripted runs through the Vercel URL (see below and the log): cross-tenant 404s, rate-limit key, cookie flags, attachments (23/23), jobs and webhooks (39/39), billing (18/18).

## Performance numbers

All from the log, measured **locally on 2026-11-21** (Docker Desktop on Windows 11, 16 CPUs, 8 GB for Docker). They are single-machine numbers, not load tests; no API throughput or latency benchmark was run.

| Measure | Value |
|---|---|
| API image size | 790 MB (178 MB compressed export) |
| Container cold start to healthy `/api/health`, existing database | median 2.23 s over 5 runs (2.12–2.26 s) |
| Cold start, fresh database (applies the migration) | 2.33 s (1 run) |
| `prisma migrate deploy` alone | median 1.49 s over 3 runs (about two thirds of the cold start) |

Azure Container Apps adds image pull and scheduling time on a scale-from-zero start.

## Deployment

| Layer | Resource |
|---|---|
| Frontend | Vercel project `nexvia-fs04-jinx`, root `FS-04/client`; `vercel.json` rewrites `/api/*` to the API so the session cookie is first-party |
| API + workers | Azure Container App `ca-fs04-api` (0.5 vCPU / 1 GiB, 1–2 replicas) in `rg-nexvia`, environment `cae-nexvia`, southeastasia; image `ghcr.io/jinxbuilds/nexvia-fs04-api:<git sha>` |
| Queue | Redis 7 container app `ca-redis` (internal TCP, `noeviction`, no persistence), shared with FS-03 under a different key prefix |
| Database | Neon free, AWS ap-southeast-1; pooled URL for the API, direct URL for migrations |
| Attachments | S3 bucket in ap-southeast-2, private, least-privilege IAM user |
| Start-up | `docker-entrypoint.sh` runs `prisma migrate deploy`, then starts the API |
| Budget | `budget-nexvia-20`, $20/month with alerts at 80 % and 100 % |

Secret values live only in git-ignored `.env.production.local` and Container App secrets. The full resource table, probes and operational notes are in [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md#deployment).

## CI/CD

**Completed and tested** (2026-11-27). Workflow: [`.github/workflows/fs04-ci.yml`](../.github/workflows/fs04-ci.yml), path-filtered to `FS-04/**` (documentation-only changes do not redeploy; the filter excludes `FS-04/**/*.md` with a negated pattern, because `paths` and `paths-ignore` cannot be combined on one event).

| Job | Runs on | What it does |
|---|---|---|
| `server` | pull requests and pushes | `npm ci`, typecheck, tests against Postgres 16 and Redis 7 service containers, build |
| `client` | pull requests and pushes | `npm ci`, typecheck, tests, build |
| `deploy` | push to `main` only, after both pass | build the server image, push `ghcr.io/jinxbuilds/nexvia-fs04-api:<commit sha>` with `GITHUB_TOKEN`, `az containerapp update` on `ca-fs04-api`, then poll `/api/health` (up to 3 minutes) |

Concurrency groups are per project, and the deploy group never cancels a running deploy. Vercel deploys the frontend separately.

**Azure login uses OIDC, with no stored Azure password.** `azure/login` exchanges GitHub's short-lived token for an Azure token through a federated credential on the user-assigned managed identity `id-gh-deploy` (resource group `rg-nexvia`). The credential trusts one subject only: this repository's `main` branch. The three repository secrets (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`) are identifiers, not credentials.

**The identity has a deliberately narrow role.** The custom role `Nexvia Container App Deployer` allows container app read/write, revision read, job read/write and `managedEnvironments/join/action`, and **not** `listSecrets`. It is assigned only on `ca-fs04-api`, `ca-fs03-api` and `job-fs03-transcode`, not on the subscription or resource group. The workflow's default token permission is `contents: read`; `packages: write` and `id-token: write` are granted to the deploy job only. The identity and role are shared by both projects' workflows.

Problems found and fixed while bringing it up (details in the log):

- First pull-request runs never started because `paths` and `paths-ignore` were combined; fixed with a negated pattern in `paths`.
- The first `main` run failed at Azure login (`AADSTS700213`): GitHub presents the subject with the owner and repository ids (`repo:<owner>@<id>/<repo>@<id>:ref:refs/heads/main`), not the plain form. The federated credential was updated and the jobs re-run.
- The container registry packages had been pushed by hand and were not linked to the repository, so `GITHUB_TOKEN` could not push; fixed by granting the repository Write under each package's Actions access.

Run links (from the log):

- Pull request run (tests and builds, deploy skipped): https://github.com/jinxbuilds/nexvia-internship/actions/runs/45957390571
- Merge of pull request 1 into `main` (`fd6ef13`), run attempt 2 after the credential fix: https://github.com/jinxbuilds/nexvia-internship/actions/runs/45958005038. The first attempt tested and pushed the image, then failed at Azure login (above).
- Result: `ca-fs04-api` ran `fd6ef135a76f334b24e54ae2fad345516e6823b7`, the image tag exists in ghcr, and `/api/health` returned 200 after the deploy.

## Known limitations

- **Deleting comments and attachments failed in the 29 Nov smoke test** from the browser used for testing (create, edit and attach worked; earlier production checks passed); not yet diagnosed, see [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md#known-issues).
- **Email invitations and email notifications are not built** (see Features).
- **Event recovery after a Redis outage can take up to an hour** when the reconnect hook misses it, because nothing polls Neon on a short timer (Neon free-tier compute budget).
- **`ca-redis` has no persistence**: a restart loses queued jobs and job history; the outbox and pending-delivery reconcile re-enqueue them.
- **Weekly summary** is covered by tests but will first run in production on a Monday 00:00 UTC.
- **Mentions** are written as `@` + the member's email; there is no autocomplete.
- **No per-workspace storage quota** (only 10 MB per file); attachment objects are deleted after the database commit, so an S3 outage at that moment leaves an orphaned private object.
- **CSRF** protection relies on the `SameSite=Lax` cookie and JSON-only endpoints; there is no CSRF token.
- **Client bundle** is one chunk of just over 500 kB; no route-level code splitting. The backlog shows at most 200 issues per project.
- **`npm audit`** reports 3 high findings in one chain under the `prisma` CLI (a ReDoS in `effect`); the API never loads it, and the suggested fix would downgrade to Prisma 6, which conflicts with the pinned Prisma 7.
- **`vercel.json` hardcodes the API host**; recreate the Container App under another name and it must be updated.
- **Rank ties** are possible if two clients insert between the same two cards at the same instant; lists tie-break on id and the next reorder repairs it.
- Real-time updates, search across projects and a burndown chart are **Planned** (P2).

More detail on each is in [DEVELOPMENT_LOG.md](DEVELOPMENT_LOG.md).
