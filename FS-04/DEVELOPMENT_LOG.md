# FS-04 — Development Log

Multi-Tenant SaaS Project Management Platform. Deadline: 30 November 2026.

Status labels: **Completed and tested** · **Implemented, not tested** · **Partially implemented** · **Planned**

---

## Feature status

### P0 — end-to-end demo works

| Feature | Status | Notes |
|---|---|---|
| Repo scaffold, docker compose (Postgres 16, Redis 7), `.env.example` | Completed and tested | Host ports 5433 / 6380. Init script creates `fs04_dev` and `fs04_test`. |
| Express 5 + TS strict + Prisma 7.10.1 (adapter-pg, `prisma.config.ts`) | Completed and tested | Prisma, @prisma/client and @prisma/adapter-pg pinned to exactly 7.10.1. |
| Schema and initial migration | Completed and tested | Compound FKs `(workspaceId, xId)` on every tenant-owned relation. |
| Auth: register / login / logout / me / session | Completed and tested | argon2id, HS256 JWT in an httpOnly SameSite=Lax cookie (Secure in production), rate limit on register/login. `GET /api/auth/session` returns `{ user: null }` (200) when signed out, so restoring the session on page load never produces a 401. |
| Workspaces, members, roles | Completed and tested | Adding a member = adding an already-registered user by email (see deviations). |
| RBAC middleware + single permission map | Completed and tested | `src/auth/permissions.ts`; each route declares its permission in its `*.routes.ts`. `GET /api/w/:slug` also returns the caller's `permissions` so the client hides actions without a second copy of the map. |
| Tenant-scoped Prisma client extension | Completed and tested | `src/lib/tenant-prisma.ts`, exposed as `req.ctx.db`. |
| Projects (with default workflow + default board) | Completed and tested | |
| Boards (CRUD + column view) | Completed and tested | KANBAN shows all issues not in a completed sprint; SCRUM shows the active sprint. |
| Default workflow (read) | Completed and tested | To Do → In Progress → In Review → Done, 7 allowed transitions. |
| Issues CRUD, keys (`PROJ-42`), fractional rank | Completed and tested | |
| Move issue between statuses (409 on illegal transition) + reorder | Completed and tested | Audit entry written in the same transaction. |
| Move issue between sprints / backlog | Completed and tested | |
| Sprints: CRUD, start (one active per project), complete (carry over) | Completed and tested | One-active rule also enforced by a partial unique index. |
| Audit log (write + read endpoint) | Completed and tested | Before/after JSON of changed fields only. |
| Vitest + Supertest suites incl. cross-tenant isolation | Completed and tested | 52 tests, real Postgres (`fs04_test`). |
| Faker seed | Completed and tested | Run manually against `fs04_dev`; not part of the automated suite. |
| Client scaffold: Vite + React 19 + TS strict + Tailwind 4, React Router, TanStack Query, RHF + Zod | Completed and tested | Dev proxy `/api` → `localhost:4000` (mirrors the planned Vercel rewrite). |
| Client auth: register, login, logout, session restore, protected routes | Completed and tested | RTL tests + manual check. |
| Workspaces: list, create, switch (slug in URL) | Completed and tested | Manual check (not covered by component tests). |
| Members page: list, add by email, change role, remove/leave | Completed and tested | Manual check (not covered by component tests). |
| Projects: list, create (opens the board) | Completed and tested | Manual check. |
| Kanban board (dnd-kit): columns from workflow, move between columns, reorder, optimistic update + rollback | Completed and tested | RTL tests (render, viewer mode, keyboard drag success, 409 and 403 rollback) + pure `planMove` tests + manual pointer drags. |
| Issue create/edit dialog (key, title, description, type, priority, assignee, points, sprint) | Completed and tested | Manual check; read-only for VIEWER, delete for OWNER/ADMIN. |
| Backlog & sprints: create, move issues, start, complete (carry over), delete planned | Completed and tested | Manual check. |
| Audit log page (OWNER/ADMIN), filter + "load older" | Completed and tested | Manual check; non-admins are redirected. |
| Role-aware UI (actions hidden per permission) | Completed and tested | Checked as OWNER and VIEWER; server still enforces everything. |
| Loading / empty / error states, tablet layout | Completed and tested | Checked at 768×1024; nav collapses below `lg`. |

### P1 — remaining brief milestones

| Feature | Status |
|---|---|
| Custom workflows (OWNER/ADMIN editor: add/rename/re-categorise/reorder/delete-with-move statuses, transition matrix; audited) | Completed and tested |
| Comments (Markdown rendered sanitised, images shown as links, edited marker, newest-first pagination, per-role rules; audited) | Completed and tested |
| Attachments (S3 presigned upload/download, confirm step, tenant key layout, stale-upload sweep, local driver; audited) | Completed and tested (in production since 2026-11-23) |
| Invitations (email invite flow; model `Invitation`) | Planned |
| Webhooks (HMAC-SHA256 over timestamp.body, 5 attempts with exponential backoff, delivery log, auto-disable after 5 failed deliveries, SSRF guard with pinned DNS, encrypted secrets; settings page) — BullMQ | Completed and tested (in production since 2026-11-24) |
| Background jobs: in-app notifications (assigned, comment, @mention, sprint started/completed; bell), sprint reports + CSV, weekly summary (Mondays 00:00 UTC), hourly maintenance — BullMQ + transactional outbox | Completed and tested (in production since 2026-11-24) |
| Billing in test mode + plan limits (Free: 2 projects, 5 members; Pro ₹999/month: unlimited projects, 50 members) — Razorpay (demo provider), Stripe kept but not demoed | Completed and tested (Razorpay, in production since 2026-11-27); Stripe: implemented and tested with fixtures, not demoed |
| Production API image (multi-stage, non-root, healthcheck, `prisma migrate deploy` on start) + `docker-compose.prod.yml` | Completed and tested |
| Client production config: `VITE_API_BASE_URL`, `vercel.json` (`/api/*` rewrite + SPA fallback) | Completed and tested (the rewrite points at the deployed API host and every production check goes through it) |
| GitHub Actions (test + deploy) | Completed and tested (2026-11-27), see the 2026-11-27 CI/CD entry in the Log |
| FS-04 README (setup, architecture, deviations), OpenAPI, diagrams | Completed and tested (2026-11-27), see the 2026-11-27 documentation entry in the Log |

### P2 — extras if time remains

| Feature | Status |
|---|---|
| Real-time board updates (SSE/WebSocket) | Planned |
| Issue search across projects, saved filters | Planned |
| Burndown chart from audit data | Planned |

---

## Deviations from the brief (repeated in FS-04/README.md)

1. **Backend framework:** the brief's tool list says Node.js/Express/Prisma, but milestones 2 and 5 mention Django REST Framework and Celery. We use **Node.js + Express + Prisma**. "Permissions per role" is an Express RBAC middleware; Celery's role will be filled by **BullMQ + Redis**. Reason: one language across both projects, and Celery has no official Windows support.
2. **Members in P0:** owners and admins add *already registered* users by email. The invitation flow (Invitation model, email link) is P1.
3. **Deleting a workflow status moves its issues without checking transitions.** The admin picks the target status; the move is recorded in the `workflow.status_deleted` audit entry (count and target) rather than as one `issue.transitioned` entry per issue.
4. **Stale-upload cleanup** — *resolved 2026-11-24.* It no longer runs on a `setInterval` in every API replica; it is part of the hourly BullMQ `hourly-maintenance` job (one run per hour across all replicas).
5. **Celery → BullMQ, workers inside the API container.** The brief's Celery jobs are BullMQ queues (`notifications`, `webhooks`, `reports`, `maintenance`) on Redis. The workers run in the `ca-fs04-api` process (`JOBS_ENABLED=true`) instead of a separate worker app, to stay within the student credit; `JOBS_ENABLED=false` turns a process into a producer only, so a separate worker can be split off later without code changes.
6. **No email notifications.** Notifications are in-app only (bell + unread count); email delivery was left out by request.

---

## Design notes

- **Tenant isolation, three layers:**
  1. `loadWorkspace` middleware resolves `/api/w/:workspaceSlug` plus the caller's membership. A non-member gets **404**.
  2. Every query on a tenant-owned model goes through `tenantClient(prisma, workspaceId)`. That client adds `workspaceId` to every `where`, fills it on create, and refuses writes into another workspace. A foreign id therefore behaves as "not found" (404).
  3. Compound foreign keys `(workspaceId, xId) → (workspaceId, id)` make the database reject cross-workspace links even if code bypasses the extension. The issue assignee is a compound FK to `Membership(workspaceId, userId)`, so the assignee must be a member.
- **Deletes:** intra-tenant references use `ON DELETE NO ACTION`, not `SET NULL`, because a `SET NULL` on a compound key would also null `workspaceId`. Services clear those references explicitly before deleting: removing a member unassigns their issues, and deleting a sprint moves its issues to the backlog.
- **Ranks:** `fractional-indexing` keys are compared byte-wise. The migration declares `Issue.rank` with `COLLATE "C"` so Postgres orders them the same way on any server locale. Prisma does not track column collation, so `prisma migrate diff` reports no drift. This was verified.
- **Hand-written SQL in the init migration:**
  - `COLLATE "C"` on `Issue.rank`.
  - The partial unique index `Sprint_one_active_per_project`.
- **Routes as data:** each module exports a `WorkspaceRoute[]` (method, path, permission, handler). The app builds the router from those lists. The cross-tenant suite reads the same list, so a new route without a cross-tenant test fails the guard test.
- **Background jobs and the transactional outbox:** a service writes a `DomainEvent` row in the same transaction as the change and its audit entry, then enqueues jobs after the commit (`jobId` = event id, so a repeat enqueue is a no-op) and stamps `dispatchedAt`. If Redis is down at that moment the request still succeeds and the event waits in the table. Every BullMQ key starts with `QUEUE_PREFIX` (`fs04`), so the Redis instance shared with FS-03 (`fs03`) is safe.
- **Neon free-compute constraint — nothing polls Postgres on a short timer.** Neon free has 100 CU-hours a month and suspends when idle, so outbox reconcile (re-dispatch undispatched events, re-enqueue PENDING webhook deliveries) runs only:
  1. at worker start-up;
  2. when the Redis connection becomes ready again after a reconnect (debounced);
  3. hourly, inside the `hourly-maintenance` job together with the stale-attachment sweep.

  The only schedulers are `hourly-maintenance` (`0 * * * *`) and `weekly-summary` (`0 0 * * 1`), both UTC; a test fails if any scheduler repeats more often than hourly. BullMQ itself polls Redis only. In the browser the unread count refetches every 60 s only while the tab is visible, and the webhook delivery log refetches only while a delivery is PENDING.
- **Webhook target safety:** the URL is checked when it is saved and again before every attempt. All resolved addresses must be public (a `BlockList` of private, loopback, link-local, CGNAT, documentation, benchmark, multicast and reserved ranges, plus 168.63.129.16 and 64:ff9b::/96); the request is then sent to the vetted address (pinned lookup, so DNS rebinding cannot swap it), redirects are not followed, and the timeout is 10 s. HTTPS is required in production. Endpoint secrets are encrypted with AES-256-GCM (`WEBHOOK_SECRET_KEY`) and shown only once.
- **Sprint report figures are snapshotted** inside the start/complete transactions (committed scope on start; completed and carried-over issues on complete), so the report job is correct even though completing a sprint moves its open issues. Reports are upserted by `sprintId`, so a retried job does not duplicate them. CSV cells that start with `= + - @` are prefixed with `'` to stop formula injection.

## Known issues

- **2026-11-29:** ~~29 Nov smoke test: delete/archive actions (FS-04 comments and attachments; FS-03 admin course archive/delete) failed from the browser used for testing.~~ Resolved 29 Nov, not a bug: dialogs suppressed in the testing browser pane; delete/archive verified working in production.

## Known limitations / issues

- **Event recovery after a Redis outage can take up to an hour** if the reconnect hook misses it (the hourly reconcile catches it); this is the price of not polling Neon.
- **`ca-redis` has no persistence.** A Redis restart loses queued jobs; the outbox and PENDING-delivery reconcile re-enqueue them, and schedulers are re-registered on every start. Job history (completed/failed lists) is lost.
- **Weekly summary** is covered by tests (processor run for a fixed week) but will only be seen in production after its first Monday 00:00 UTC run.
- **Notifications are in-app only** (no email, no push). The bell polls; there is no live push to the browser.
- **Mentions** are written as `@` + the member's email; there is no @-autocomplete.
- **Attachment objects are deleted after the database commit.** If S3 is unreachable at that moment the row is gone but the object stays (logged as `failed to delete stored attachment`). Objects are private and keyed per workspace, so this costs storage, not data exposure.
- **A very slow upload can race the stale sweep.** The sweep removes PENDING rows older than 1 hour; upload URLs expire after 5 minutes, so an upload would have to start in time and still be running an hour later to leave an orphaned object.
- **No per-workspace storage quota** yet (only the 10 MB per-file limit).

- **Rank ties:** two clients inserting between the same two cards at the same moment can produce equal ranks. Lists tie-break on `id`, and the next reorder fixes it. Rebalancing is not implemented.
- **pg deprecation warning in tests:** pg 8.23 warns "Calling client.query() when the client is already executing a query". The stack trace shows it comes from inside `@prisma/adapter-pg` (parallel relation loads inside an interactive transaction), not from our code. It is harmless with pg 8. Re-check when upgrading Prisma or pg.
- **`npm audit`:** reports 3 high-severity findings, all one chain: `prisma` CLI → `@prisma/config` → `effect` (ReDoS in `Schema.TemplateLiteral`). Since the production image runs `prisma migrate deploy` on start, `prisma` is now a production dependency, so this package ships in the runtime image (`npm audit --omit=dev` reports it). The API process never loads it; only the migrate step does, and only on our own config and schema, with no user input. The suggested `audit fix --force` would downgrade to Prisma 6, which conflicts with the pinned Prisma 7, so it was not applied. Re-check on the next Prisma 7 patch release.
- **Runtime image size (790 MB):** about 250 MB is the Prisma CLI and what it pulls in (Studio, `@prisma/dev` with pglite, a TypeScript binary). That is the cost of migrating on start. If it matters, migrations can move to a separate one-off job image and the API image drops the CLI.
- **`vercel.json` hardcodes the backend host.** A static `vercel.json` cannot read environment variables in rewrites. `vercel.ts` was considered and not used: its docs do not mark it generally available, its helpers need the extra `@vercel/config` package, and environment variables in rewrite destinations are not documented. If the Container App is recreated under another name or environment, update the host (see "Deployment").
- **Interactive transactions:** the default Prisma timeout (5 s) applies. This is fine for current workloads.
- **CSRF:** for now, protection relies on the `SameSite=Lax` cookie plus JSON-only endpoints. A CSRF token is not implemented.
- **Backlog page size:** the backlog loads a project's issues in one request, capped at 200 (the API's maximum). Beyond that it shows a "showing the first N of M" notice; pagination is not implemented.
- **Board moves while another move is pending:** each drag sends its own request. A second drag before the first finishes works, but if the first is rejected the rollback restores the board as it was before the first drag, then the board is refetched from the server.
- **Client bundle size:** the production build is one chunk of just over 500 kB (Vite warns). Route-level code splitting is not done yet.
- **`.claude/launch.json`** (repo root) holds the local dev-server launch config used for the manual check. It is local tooling and is not part of the project commits.

## Planned improvements

- **Replace window.confirm on destructive actions with an in-app confirm dialog (some browsers and embedded browsers suppress JS dialogs)** (Planned).

## Performance numbers

Measured locally on 2026-11-21: Docker Desktop 29.9.3 on Windows 11, 16 CPUs, 8 GB for Docker.

**API image** (`fs04-api:local`, `node:26-alpine`, production dependencies only)

| Measure | Value |
|---|---|
| Image size (`docker image inspect`) | 790 MB (790,103,850 bytes) |
| Compressed export (`docker save \| gzip -1`), a proxy for registry pull size | 178 MB |
| Build-stage image used only by the seed service | 1.2 GB |

**Container cold start.** Measured from `docker compose up -d api` (container removed, Postgres already healthy) until `GET /api/health` on the host returns 200. This includes container creation, `prisma migrate deploy`, Node start and the first database query.

| Case | Runs | Result |
|---|---|---|
| Fresh database (applies the initial migration) | 1 | 2.33 s |
| Existing database (no pending migrations) | 5 | median 2.23 s (2.12–2.26 s) |
| `prisma migrate deploy` alone, no pending migrations | 3 | median 1.49 s |

About two thirds of the cold start is the migrate step. These are local numbers; Azure Container Apps adds image pull and scheduling time on a scale-from-zero start.

---

## Deployment

Production stack, set up 2026-11-21. Secret **values** live only in the git-ignored `FS-04/.env.production.local` and in Container App secrets; this section lists names only.

| Layer | Resource | Where / value |
|---|---|---|
| Frontend | Vercel project `nexvia-fs04-jinx` (Hobby), root directory `FS-04/client`, Vite preset | https://nexvia-fs04-jinx.vercel.app (replaced the first project, `nexvia-internship`, whose domain was removed on 2026-11-21) |
| API proxy | `FS-04/client/vercel.json` rewrites `/api/*` to the API host, so the session cookie stays first-party | — |
| Azure subscription | Azure for Students | region **southeastasia** |
| Resource group | `rg-nexvia` | plus the platform-managed `ME_cae-nexvia_rg-nexvia_southeastasia` (do not edit) |
| Logs | Log Analytics workspace `log-nexvia`, 30-day retention | — |
| Network | VNet `vnet-nexvia` (10.20.0.0/16), subnet `snet-cae` (10.20.0.0/27, delegated to `Microsoft.App/environments`) | needed for internal TCP ingress (Redis, later) |
| Container Apps environment | `cae-nexvia`, workload profiles, Consumption profile only | default domain `salmonsea-d02a89f1.southeastasia.azurecontainerapps.io` |
| API | Container App `ca-fs04-api`, external ingress → port 4000, 0.5 vCPU / 1 GiB, min 1 / max 2 replicas | https://ca-fs04-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io |
| Image | `ghcr.io/jinxbuilds/nexvia-fs04-api:<git sha>`, public package | current tag `6f113ebf53f2d773e5b84a44e19b5d37f4f59acb` (2026-11-27, billing fix; before it `0bc68634ca6af6844a535b0d7fed352e07f75e8c` the same day, and `438ed2c…` 2026-11-24, digest `sha256:816d6d77…`; previous `881e438…` 2026-11-23; first deployed tag `dd0ce79705c259b8ddbc40819a3f2e97040af81d`) |
| Attachments | S3 bucket `nexvia-fs04-attachments-048d03` (**ap-southeast-2**), IAM user `nexvia-fs04-app` | see the attachments entry in the log |
| Database | Neon free, AWS **ap-southeast-1**, database `neondb` | pooled URL for the API, direct URL for migrations and the seed |
| Budget | `budget-nexvia-20`: $20/month (Nov 2026 – May 2027), alerts at 80 % and 100 % actual, 100 % forecast, sent to the subscription Owner role | subscription scope |
| Source | private GitHub repo `jinxbuilds/nexvia-internship`, branch `main` | — |

**Container App configuration**
- Secrets: `database-url`, `direct-database-url`, `jwt-secret`, `aws-access-key-id`, `aws-secret-access-key` (the last two added 2026-11-23), `redis-url`, `webhook-secret-key` (both added 2026-11-24), `razorpay-key-id`, `razorpay-key-secret`, `razorpay-webhook-secret` (added 2026-11-27; env `BILLING_PROVIDER=razorpay` and the three `RAZORPAY_*` as secretrefs). `redis-url` points at `ca-redis:6379` (internal TCP ingress, short name, the same form `ca-fs03-api` uses) with the password from `FS-03/.env.production.local`.
- Environment variables: `NODE_ENV=production`, `PORT=4000`, `TRUST_PROXY_HOPS=2`, `DATABASE_URL` (secretref `database-url`, pooled), `DIRECT_DATABASE_URL` (secretref `direct-database-url`), `JWT_SECRET` (secretref `jwt-secret`, newly generated for production), `STORAGE_DRIVER=s3`, `S3_BUCKET=nexvia-fs04-attachments-048d03`, `S3_REGION=ap-southeast-2`, `AWS_ACCESS_KEY_ID` (secretref `aws-access-key-id`), `AWS_SECRET_ACCESS_KEY` (secretref `aws-secret-access-key`). The URL lifetimes use the defaults (upload 300 s, download 60 s). Since 2026-11-24 also `REDIS_URL` (secretref `redis-url`), `WEBHOOK_SECRET_KEY` (secretref `webhook-secret-key`, newly generated for production) and `QUEUE_PREFIX=fs04`; `JOBS_ENABLED` uses its default (true), so both replicas run the workers.
- Probes: **startup** HTTP `GET /api/health` (checks the database once per start; 5 s period, up to 30 failures for a Neon cold start); **liveness** TCP 4000 every 30 s; **readiness** TCP 4000 every 10 s. Liveness and readiness deliberately do not touch the database, so Neon free can suspend when idle; an always-on DB probe would use about 180 of the 100 free compute-hours a month.
- Start-up: `docker-entrypoint.sh` runs `prisma migrate deploy` over `DIRECT_DATABASE_URL`, then starts the API. The first start applied `20261120174918_init`; revision `ca-fs04-api--0000001` (2026-11-23) applied `20261122135945_comments` and `20261122140814_attachments`. Revision `ca-fs04-api--0000002` (2026-11-24) applied `20261124064025_domain_events`, `20261124070131_notifications`, `20261124084016_webhooks` and `20261124085337_sprint_reports` (all additive).
- Background jobs (since 2026-11-24): the BullMQ workers run inside `ca-fs04-api` (both replicas) against the shared `ca-redis` (`maxmemory 200mb`, `noeviction`, no persistence); every FS-04 key starts with `fs04:`, FS-03 uses `fs03:`. Finished jobs are kept 1 day (failed 7 days), at most 1,000 per queue. No separate worker app.

**Local-only values** (`FS-04/.env.production.local`, git-ignored): `DATABASE_URL`, `DIRECT_DATABASE_URL`, `JWT_SECRET`, `SEED_USER_PASSWORD`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `REDIS_URL`, `WEBHOOK_SECRET_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.

**CI/CD**
- CI/CD deployment from GitHub Actions: **Completed and tested** (2026-11-27), see the CI/CD entry in the Log.

**Operational notes**
- Vercel Hobby only builds commits whose author is the Vercel account's GitHub user. Earlier commits are linked to another GitHub account (the global git email), so this repository now sets a repo-local `user.email` (the jinxbuilds GitHub noreply address). History was not rewritten.
- `az` from Git Bash: set `MSYS_NO_PATHCONV=1`, otherwise resource IDs such as `/subscriptions/...` are rewritten into Windows paths.
- `az containerapp logs show` can crash with `UnicodeEncodeError: 'charmap'` on Prisma's tree characters (Windows console encoding). `az.cmd` runs Python in isolated mode, so `PYTHONIOENCODING` is ignored; call the CLI's Python with UTF-8 mode instead: `"C:/Program Files/Microsoft SDKs/Azure/CLI2/python.exe" -X utf8 -IBm azure.cli containerapp logs show ...`.
- Seeding production from a developer machine: run with `NODE_ENV=development`, the direct URL and `DB_TRANSACTION_TIMEOUT_MS=30000` (about 68 ms per round trip to Singapore).

**Production verification (2026-11-21), Completed and tested.** The first Vercel build (commit `a709184`) succeeded. A script then made one request per feature through `https://nexvia-internship.vercel.app/api/...` (the first Vercel project, since removed), using the seeded accounts: **23/23 checks passed.**
- Auth: login (200), me (200), logout (204, then me 401). Session cookie flags: `Path=/; HttpOnly; Secure; SameSite=Lax`.
- Rate limiting: `RateLimit-Policy: "20-in-15min"`. The policy's partition key equals the hash of the test machine's own public IPv4, so behind Vercel + the Container Apps ingress the limiter keys on the real client (`TRUST_PROXY_HOPS=2`), not on a Vercel edge address.
- Workspaces: list (200), create (201), delete (204).
- Projects: list (200). Workflow: 4 statuses, 7 transitions. Boards: list and get board (200 / 200).
- Issues: create (201, key `WEB-<n>`), list (200).
- Kanban: illegal move To Do → In Review **409 `ILLEGAL_TRANSITION`**; legal move To Do → In Progress 200. The audit log contains the `issue.transitioned` entry.
- Sprints: list (200), create (201). Members: list (200).
- **Cross-tenant, as the globex-demo OWNER with acme-demo IDs: 404 on all four** (acme's slug; acme project ID, acme issue ID and a move of the acme issue, each through their own workspace).
- The temporary workspace, issue and sprint were deleted afterwards (204 each). An earlier run that stopped part-way (a bug in the check script, not the app) left one workspace and issue; both were removed. Issue keys WEB-41 and WEB-42 were used by those test issues and are not reused.
- Browser: the deployed SPA redirects to `/login`, `/api/auth/session` returns 200 through the rewrite, no console errors. An interactive sign-in and board drag in the browser was not part of this automated pass.
- **New Vercel project (2026-11-21):** the frontend moved to `nexvia-fs04-jinx`, and the old `nexvia-internship.vercel.app` domain is gone (404). Checked on the new URL:
  - the page is the FS-04 client (title "FS-04 Projects"), and a deep link returns the SPA (200);
  - `/api/health` returns `{"status":"ok"}`, `/api/auth/session` returns 200 and `/api/auth/me` returns 401 JSON;
  - `/api/workspaces` returns the same 401 as the `ca-fs04-api` host. That route only exists in the FS-04 API, so the rewrite reaches `ca-fs04-api`.

## Log

### 2026-11-20 — P0 backend

**Done**
- Initialised the repo (`main`), `.gitignore`, `.gitattributes` (LF), FS-04 folders, docker compose, `.env.example`. The local `.env` has generated secrets and is git-ignored.
- Server: Express 5 + TypeScript 7 (strict, NodeNext ESM) + Zod 4 + pino + helmet + express-rate-limit.
- Prisma 7.10.1 setup:
  - `prisma-client` generator with ESM output in `src/generated/prisma`, git-ignored and regenerated by `postinstall`.
  - `prisma.config.ts` loads `FS-04/.env`.
- Migration `init`: 11 models, compound FKs, rank collation, partial unique index for one active sprint.
- Modules: auth, workspaces, members, projects, workflows, boards, issues, sprints, audit.
- Tests (Vitest 5 + Supertest, real Postgres, files run serially, tables truncated before each test). **49/49 passing:**
  - `auth` (8)
  - `workspaces-members` (10)
  - `rbac` (2: permission map + a 4-role × 9-action HTTP matrix)
  - `projects-boards` (7)
  - `issues` (11)
  - `sprints` (4)
  - `tenant-isolation` (7)
- **Tenant-isolation suite** (33 workspace routes):
  - every route called with another workspace's slug;
  - every route that takes an id called with another workspace's ids;
  - 9 cases with foreign ids in request bodies;
  - filter-leak checks;
  - direct tests of the scoped client;
  - database-level FK rejection.
  - B's data is snapshotted before and after and must be identical.
- **Mutation check:** with the scoping extension temporarily disabled, 4 of the 7 isolation tests fail. The other 3 are covered by membership checks and database FKs, which still held. The extension was then restored.
- Seed: 9 demo users (`@demo.test`), 2 workspaces, 3 projects, 9 sprints (completed/active/planned), 120 issues. All of it goes through the service layer, so audit entries and transitions are real. Re-running the seed replaces only the demo data.
- Smoke test with `npm run dev`-equivalent: logged in as a seeded owner, listed projects, loaded the scrum board for the active sprint, and got 404 on the other demo workspace.

### 2026-11-21 — P0 frontend

**Done**
- Server additions (with tests, 52/52 passing):
  - `GET /api/w/:slug` now includes `permissions` for the caller's role.
  - New `GET /api/auth/session`: 200 with the profile or `{ user: null }`.
- Client in `FS-04/client`, every page backed by the real API (no mock data in the app):
  - Login, register, logout and session restore.
  - Workspace list, create and switch.
  - Projects, members and audit log pages.
  - Kanban board with dnd-kit: pointer and keyboard dragging, optimistic update with rollback, the server's message shown on 409/403.
  - Issue create/edit dialog.
  - Backlog and sprints page.
- Client tests (Vitest + React Testing Library + MSW, which intercepts fetch inside tests only): **17/17 passing**.
  - `auth` (5): session restore, redirect + return to `next`, wrong password, form validation, logout.
  - `board` (6): column rendering, scrum empty state, viewer read-only mode, keyboard drag success, 409 rollback with the optimistic state checked while the request is pending, 403 rollback.
  - `moveLogic` (6): pure move planning and the transition check.
  - Mutation check: with the rollback (and refetch) removed from `useMoveIssue`, both rollback tests fail.
- Bugs found and fixed during testing:
  - The issue dialog dropped the current sprint when its options loaded late, so saving would have moved the issue to the backlog. The form now renders only after the issue, members and sprints have loaded.
  - After signing in from a redirect, the app went to `/` instead of `?next=`.
  - Pointer drops picked the wrong column (`closestCorners`). Now pointer-first collision detection, preferring cards over columns.
  - Visually hidden buttons in off-screen cards caused a page-wide horizontal scrollbar.
  - The logout request showed as aborted because the empty 204 body was never read.
  - The create dialog focused the Close button instead of the title.
- Manual check, with docker compose + API + Vite dev server running, in the in-app browser:
  - Signed in as the seeded Acme OWNER:
    - projects;
    - board: legal drag; illegal To Do → In Review drag rejected with the workflow message and rolled back; reorder within a column, still in place after reload;
    - edited and created issues;
    - backlog: created a sprint, moved an issue, completed a sprint with carry-over, started the next one;
    - members: added a user and changed a role;
    - audit log: filter and "load older";
    - created a workspace and a project; added a Kanban board to it;
    - logged out; registered a new account.
  - Signed in as the seeded VIEWER: no write actions anywhere, drag disabled, issue dialog read-only, `/audit` redirects.
  - Tablet width (768×1024): no page-level horizontal scroll; the navigation collapses into a menu.
  - Final clean pass in a fresh tab after reseeding (OWNER, then VIEWER): **no console errors or warnings, and every API request returned 2xx.** Non-2xx responses seen only in earlier, deliberate steps: the illegal move (409), a workspace the user is not in (404), and the API briefly offline during a restart (502).

**Next**
- P1 backend: custom workflows, comments, attachments, invitations, BullMQ jobs, Stripe.
- FS-04 README with setup, architecture and deviations.

### 2026-11-21 — Production containers

- `server/Dockerfile`: build stage (`npm ci`, `prisma generate`, `tsc`), then a runtime stage with production dependencies only, running as the image's non-root `node` user, plus a `HEALTHCHECK` on `/api/health` and a `.dockerignore`. `docker-entrypoint.sh` runs `prisma migrate deploy`, then `exec`s the API. `prisma` moved from devDependencies to dependencies for this.
- **Clean `npm ci` in Docker (npm 11 install scripts):**
  - The first clean `npm ci` failed: the project's `postinstall` (`prisma generate`) loads `prisma.config.ts`, and `env("DATABASE_URL")` throws when the variable is unset. Fixed by reading `process.env.DATABASE_URL`; `generate` does not need a database.
  - Of the four dependency scripts npm 11 skips, only `@prisma/engines` is needed: it downloads the schema engine. Without it, `migrate deploy` tries to download the engine at start and fails as the non-root user.
  - It is approved in `package.json` `allowScripts`, pinned to 7.10.1. `argon2` (prebuild check only; the musl prebuild loads and hashes), `esbuild` (dev-only binary check) and `prisma` (preinstall version check) are recorded as denied. `npm install-scripts ls` reports nothing unreviewed.
  - The runtime stage installs with `--ignore-scripts`, then runs `npm rebuild @prisma/engines`.
- `docker-compose.prod.yml`: Postgres, Redis and the API built from the Dockerfile, with its own project name, volumes and port 4010. The `seed` service (profile `seed`) runs from the build stage. It sets `NODE_ENV=development`, because `seed.ts` refuses to run in production.
- Checked against the running stack: the container reports healthy, migrations are applied on first start, and the seed runs. As the seeded OWNER: login (cookie `HttpOnly` + `Secure`), me, workspaces, projects, workflow, boards, board, create issue (201), illegal move (409 `ILLEGAL_TRANSITION`), allowed move (200, audit entry `issue.transitioned`), sprints, members, audit log, delete issue (204). As a user of another workspace: this workspace's project ID (404) and this workspace's routes (404).
- Client: the API origin comes from `VITE_API_BASE_URL` (empty = same origin), with `.env.example` and `vercel.json` (`/api/*` rewrite with a placeholder host, SPA fallback). The production build was served by a local stand-in for the Vercel rewrite in front of the container: the deep link loads, `/api/auth/session` goes through the proxy, and the app redirects to login.
- Tests: server 52 and client 17 passing; typecheck and build clean.
- Image sizes and cold-start times recorded under "Performance numbers".

### 2026-11-21 — Deployment prep: proxy hops and migration URL

- **Trust proxy:** production traffic passes two proxies, the Vercel edge (`/api/*` rewrite) and then the Azure Container Apps ingress. With `trust proxy` = 1, `req.ip` was the Vercel edge address, so every browser behind the same edge node shared one auth rate-limit budget. The hop count is now `TRUST_PROXY_HOPS` (default 1; set to 2 in Azure). `req.secure` was already correct, because the ingress sets `X-Forwarded-Proto: https`. Limitation: a client calling the raw `*.azurecontainerapps.io` host directly can spoof one `X-Forwarded-For` hop. This is accepted, because Vercel has no fixed egress IPs to allow-list on the free plan.
- **Migrations through Neon:** `docker-entrypoint.sh` now runs `prisma migrate deploy` with `DIRECT_DATABASE_URL` when it is set (Neon's pooled URL does not support migrate's advisory locks), and falls back to `DATABASE_URL`.
- Tests: two new auth tests (per-client limit behind two hops; shared budget with one hop). Server 54 passing, typecheck clean. Prod image rebuilt; the local prod stack starts healthy and the fallback path applied migrations ("No pending migrations").
- Status: **Completed and tested**.

### 2026-11-21 — Production seed and transaction timeout

- **Seeding Neon from a developer machine:** the first run failed with `P2028`. An interactive transaction (issue transition plus audit entry) took 5.46 s against Prisma's 5 s default, because each round trip from the machine to Neon (Singapore) takes about 68 ms. The run had stopped part-way (2 workspaces, 9 users, 109 of 120 issues); the seed removes its own demo data first, so a rerun was safe.
- **Fix:** an optional `DB_TRANSACTION_TIMEOUT_MS` (default 5000, the same as Prisma's default) is passed as `transactionOptions.timeout` to the Prisma client. The production API leaves it unset; the Container App and Neon are both in Singapore (about 1–2 ms apart). It was set to 30000 for the one-off seed only.
- The seed was rerun against the direct URL with `NODE_ENV=development` (seed.ts refuses production): 2 workspaces, 9 demo users (`@demo.test`), 120 issues. The demo password is kept as `SEED_USER_PASSWORD` in the git-ignored `FS-04/.env.production.local`.
- Tests: server 54 passing; typecheck clean.
- Status: **Completed and tested**.

### 2026-11-22 — P1: custom workflows

- **API** (`server/src/modules/workflows/`), all OWNER/ADMIN (`workflow:write`) except the read:
  - `POST /projects/:projectId/workflow/statuses` add; `PATCH /workflow-statuses/:statusId` rename / change category; `POST /projects/:projectId/workflow/statuses/reorder` (must list every status once);
  - `DELETE /workflow-statuses/:statusId?moveToStatusId=` — required when the status still has issues (400 `MOVE_TARGET_REQUIRED` with the count); issues are appended to the end of the target column; its transitions go with it (FK cascade); positions are compacted;
  - `PATCH /projects/:projectId/workflow/transitions` replaces the whole matrix (unknown status → 404, self-loop → 400, duplicates collapsed).
- **Rules, checked in the same transaction as the change:** at least one status in each of TODO / IN_PROGRESS / DONE (409 `WORKFLOW_CATEGORY_REQUIRED`, listing what is missing); unique names (409). New issues now start in the first **TODO-category** status by position, so a reorder cannot make issues start in Done. Moves read the transition table live, so an edited matrix applies to the next move.
- **Audit:** one `workflow.*` row per change (`status_created`, `status_updated`, `statuses_reordered`, `status_deleted`, `transitions_updated`) with before/after; `workflow` added to the audit-log filter.
- **Client:** `/w/:slug/p/:projectId/settings/workflow` ("Edit workflow" on the board for OWNER/ADMIN; other roles see a notice). Status rows with name/category/save, ↑/↓ reorder, add form, delete dialog asking where the issues go, checkbox transition matrix with Save/Reset and a "no way in" badge for unreachable statuses. Successful edits update the cached workflow and invalidate boards, issues and the workflow audit list, so the board reflects changes immediately.
- **Tests:** server `workflows.test.ts` (9: CRUD + audit rows, first-TODO rule, category invariant, duplicates, transition enforcement after edits, self-loops, delete-with-move and order, empty delete, roles) + RBAC row + cross-tenant suite (5 new routes, 3 body cases with another workspace's status ids); client `workflow.test.tsx` (7). Server 63, client 24 passing; typecheck and build clean.
- **Manual check (local):** added a status, edited the matrix, Kanban board showed the new column, audit page listed the `workflow.*` entries.
- Status: **Completed and tested**.

### 2026-11-22 — P1: comments on issues

- **Model:** `Comment` (migration `20261122135945_comments`): compound FK to `Issue (workspaceId, id)` with `ON DELETE CASCADE`, so comments go with their issue; index `(workspaceId, issueId, createdAt, id)` for the list. Added to the tenant-scoped models and the test TRUNCATE list.
- **API** (`server/src/modules/comments/`):
  - `GET /issues/:issueId/comments?cursor&limit` — newest first, keyset pagination on `(createdAt, id)` with an opaque cursor (limit 1–50, default 20); `{ data, nextCursor }`.
  - `POST /issues/:issueId/comments` — body 1–10 000 characters after trimming.
  - `PATCH /comments/:commentId` — **author only**, whatever the role (403 otherwise); sets `editedAt` (saving identical text is not an edit).
  - `DELETE /comments/:commentId` — the author, or OWNER/ADMIN (`comment:moderate`).
  - Permissions: `comment:read` all roles, `comment:write` OWNER/ADMIN/MEMBER, `comment:moderate` OWNER/ADMIN. VIEWER is read-only.
- **Audit:** `comment.created`, `comment.updated` (before/after text), `comment.deleted` (deleted text and original author); `comment` added to the audit filter.
- **Client:** comments section at the bottom of the issue dialog (`IssueComments.tsx`): add box (Markdown), list with author, time and "(edited)" marker, "Load older comments", Edit for your own, Delete for your own or for OWNER/ADMIN. Rendering (`Markdown.tsx`): `react-markdown` 10.1.0 + `remark-gfm` 4.0.1 + `rehype-sanitize` 6.0.0. Raw HTML in the source is not rendered, `rehype-sanitize` applies GitHub's allow-list, unsafe URLs (`javascript:` etc.) are removed, links open in a new tab with `rel="noopener noreferrer nofollow"`, and **images are never loaded**: `![alt](url)` renders as a link (text = alt, or the URL), so a comment cannot make readers' browsers fetch a third-party URL.
- **Tests:** server `comments.test.ts` (5: create/edit/audit, validation, cursor pagination, full role matrix incl. "owner cannot edit someone else's comment", delete audit + cascade with the issue) + cross-tenant suite (4 new routes, comments in the snapshot); client `comments.test.tsx` (7: Markdown + XSS stripping, images as links with no `<img>`, edited marker + load older, viewer read-only, member/admin button visibility, post/edit/delete flow). Server 68, client 31 passing; typecheck and build clean.
- **Manual check (local):** posted a comment with bold, code, a list, a link, an image and inline `<b onclick>`: the image rendered as a link, no `<img>` or `onclick` in the DOM, and the browser made no request to the image host.
- Status: **Completed and tested**.

### 2026-11-22 — P1: attachments on issues (AWS S3)

- **Model:** `Attachment` (migration `20261122140814_attachments`): `fileName`, `contentType`, `sizeBytes`, `storageKey` (unique), `storageDriver` (LOCAL | S3), `status` (PENDING | READY), `confirmedAt`; compound FK to `Issue` with `ON DELETE CASCADE`. Ids are generated in the API because the key needs the id before the row exists.
- **Key layout (per tenant):** `workspaces/<workspaceId>/issues/<issueId>/<attachmentId>/<safe file name>` (ASCII, accents stripped, at most 100 characters, extension kept). The original name is kept for display and downloads.
- **Allow-list:** PNG, JPEG, GIF, WebP, PDF, ZIP, DOCX, XLSX, PPTX, TXT/LOG, CSV, Markdown, JSON. The extension must match the declared type; size 1 byte to 10 MB.
- **API** (`server/src/modules/attachments/`, drivers in `server/src/storage/`):
  - `POST /issues/:issueId/attachments` `{fileName, contentType, sizeBytes}` creates a PENDING row and returns the upload target. S3: a presigned PUT (5 min) that signs `content-type` and `content-length`, so S3 refuses any other type or size; no checksum parameter (`requestChecksumCalculation: "WHEN_REQUIRED"`).
  - `POST /attachments/:attachmentId/confirm` (uploader only): HeadObject (missing: 409 `UPLOAD_NOT_FOUND`); the size must match (else the object is deleted, 400 `SIZE_MISMATCH`); the first 512 bytes must fit the type (magic bytes; text types must contain no NUL byte; else deleted, 415 `CONTENT_MISMATCH`). Then PENDING becomes READY through a **conditional** update, with an `attachment.created` audit row, in one transaction.
  - `GET /issues/:issueId/attachments` lists READY attachments. `GET /attachments/:attachmentId/download` returns `{url, expiresAt}`: a presigned GET (60 s) with `response-content-disposition: attachment; filename="…"; filename*=UTF-8''…` and the recorded content type. It is issued only after the session, workspace membership, role (`attachment:read`) and tenant-scoped lookup succeed; `Cache-Control: no-store`.
  - `DELETE /attachments/:attachmentId`: the uploader, or OWNER/ADMIN (`attachment:moderate`). Row and `attachment.deleted` audit in a transaction, then the object.
  - Deleting an issue, project or workspace collects the attachment keys in the same transaction and deletes the objects after the commit.
  - Permissions: `attachment:read` for all roles, `attachment:write` for OWNER/ADMIN/MEMBER, `attachment:moderate` for OWNER/ADMIN.
- **Local driver** (the default, for development and tests): files under `server/uploads/` (git-ignored). The upload target is `PUT /api/w/:slug/attachments/:id/content` (sent as `application/octet-stream`, at most the declared size, confirmed in the same request); downloads stream from `GET …/content` with the same headers. Both sit behind the normal auth and tenant checks. With S3 active the API refuses bytes (409 `DIRECT_UPLOAD_REQUIRED`).
- **Stale uploads, safe with several replicas:** `removeStaleAttachments` runs at API start-up and hourly (`server.ts`). It deletes PENDING rows older than 1 hour with a single `DELETE … WHERE status = 'PENDING' AND "createdAt" < cutoff RETURNING "storageKey"`. Postgres locks each row it deletes, so when two replicas sweep at the same time the second DELETE waits, re-checks the condition and skips rows that are already gone: every key is returned to exactly one replica, and only that replica deletes the object (DeleteObject is idempotent anyway). Confirm only moves a row that is still PENDING (`updateMany … where status = PENDING`; a count of 0 gives 409), so a sweep/confirm race ends either as a swept upload (confirm fails and the client shows an error) or as a READY attachment, never as a READY row without its object. A test runs two sweeps concurrently and checks each stale row is removed exactly once. The S3 lifecycle rule also aborts incomplete multipart uploads after 1 day.
- **Client:** an "Attachments" section in the issue dialog (`IssueAttachments.tsx`): file picker with the same allow-list and 10 MB check; PUT to the target (presigned S3 URL **without** credentials, the API URL with the session cookie); confirm when required; list with size, uploader and date; Download (a fresh URL each time); Delete for the uploader or OWNER/ADMIN. VIEWER can only download.
- **AWS resources** (the account's project home region **ap-southeast-2**, CLI profile `nexvia`):

| Resource | Configuration |
|---|---|
| S3 bucket `nexvia-fs04-attachments-048d03` | ap-southeast-2; Block Public Access (all four); Object Ownership `BucketOwnerEnforced` (ACLs off); default encryption SSE-S3 (AES256) with bucket key; CORS: origins `http://localhost:5173` and `https://nexvia-fs04-jinx.vercel.app`, methods PUT/GET/HEAD, header `content-type`, expose `ETag`, max age 3000 s; lifecycle `abort-incomplete-uploads` (prefix `workspaces/`, 1 day); bucket policy `DenyInsecureTransport` (denies any request with `aws:SecureTransport = false`). |
| IAM user `nexvia-fs04-app` | Tag `project=nexvia-fs04`. Inline policy `fs04-attachments`: `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::nexvia-fs04-attachments-048d03/workspaces/*` only (no ListBucket, no other bucket, no IAM). One access key, stored only in the git-ignored `FS-04/.env.production.local`, written there by a script without being printed. |

- **Environment variables** (names only; see `.env.example`): `STORAGE_DRIVER` (local or s3), `UPLOADS_DIR`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_UPLOAD_URL_TTL_SECONDS` (default 300), `S3_DOWNLOAD_URL_TTL_SECONDS` (default 60). With `STORAGE_DRIVER=s3` the bucket, region and both keys are required at start-up.
- **Tests:**
  - Server `attachments.test.ts` (8, local driver): full flow with headers and audit; validation and viewer 403; size and content mismatch; uploader-only PUT; per-role delete with file removal; cleanup on issue, project and workspace delete; concurrent sweep; a swept upload cannot be confirmed.
  - Server `attachments-s3.test.ts` (5, in-memory S3 client with the real presigner): PUT host, region, key layout, `X-Amz-SignedHeaders=content-length;content-type;host`, expiry, no checksum; the API refuses bytes; confirm missing / ok / twice / wrong size / wrong magic bytes; GET expiry, `response-content-disposition`, `response-content-type`; cross-tenant download, list, confirm and delete return 404 with no URL; the object is deleted with the attachment and with its issue.
  - RBAC and cross-tenant suite: 7 new routes, attachments in the snapshot.
  - Client `attachments.test.tsx` (8): S3 flow with `credentials: "omit"` and confirm; local flow with cookies; client-side type and size refusal; a failed S3 PUT shows the error and skips confirm; download; viewer; member and admin delete.
  - Server 81, client 39 passing; typecheck and build clean.
- **Real AWS check from localhost** (local API with `STORAGE_DRIVER=s3`, local database; `node scripts/check-attachments-aws.mjs http://localhost:4000 nexvia-fs04-attachments-048d03 nexvia`): **23/23 passed.**
  - Presigned PUT to the Sydney bucket under the tenant key. S3 itself rejected a PUT with another Content-Type (403) and with another size (403); the signed PUT returned 200; confirm gave READY.
  - Download: bytes identical, `Content-Disposition: attachment; …filename*=UTF-8''…`, `Content-Type: application/pdf`, `x-amz-server-side-encryption: AES256`, URL valid for 60 s.
  - **Anonymous GET of the object: 403**; anonymous listing 403; plain HTTP 403.
  - **A user of another workspace: download, list and delete all 404, with no URL in the response.**
  - Delete 204, then HeadObject 404.
  - Also uploaded a PDF from the browser on `http://localhost:5173` through the UI (bucket CORS, presigned PUT, confirm).
  - App key scope: listing the bucket, writing outside `workspaces/`, listing buckets and IAM calls are all AccessDenied; writing and deleting inside `workspaces/` work.
- Status: **Completed and tested** locally and against AWS; deployed on 2026-11-23 (next entry).

### 2026-11-23 — P1 deployed: workflows, comments, attachments

- **Merge:** `origin/main` (with the FS-03 S3/CloudFront work, `e497e72`) was merged into `feat/fs04-workflows-comments-attachments` as `5089008`, not rebased, so the image commit `881e438` stays in `main`'s history. No file was changed on both sides. Before pushing, all four suites passed: FS-04 server 81, FS-04 client 39, FS-03 server 80, FS-03 client 37.
- **Image:** `ghcr.io/jinxbuilds/nexvia-fs04-api:881e438673232f57856c6d9257afcae84085c600` (digest `sha256:6aa5b0ad…`). Before the push it was run locally against the local database in S3 mode: health ok, migrations applied, listening.
- **`ca-fs04-api`:** added the secrets `aws-access-key-id` and `aws-secret-access-key` (written from `.env.production.local` by a script, values never printed), then one update with the new image and the storage variables (see "Container App configuration"). Revision `ca-fs04-api--0000001` is healthy with 100 % of the traffic; on start it applied the comments and attachments migrations to Neon (both only add tables). Replicas stay min 1 / max 2; the stale-upload sweep is safe with both (see the attachments entry).
- **Frontend:** `main` fast-forwarded `e497e72 → 5089008` and pushed; Vercel rebuilt `nexvia-fs04-jinx` (new bundle with the attachments UI).
- **Production check, attachments** (`node scripts/check-attachments-aws.mjs https://nexvia-fs04-jinx.vercel.app nexvia-fs04-attachments-048d03 nexvia`): **23/23 passed** through the Vercel rewrite. The checks:
  - presigned PUT to the Sydney bucket under the tenant key;
  - S3 rejected a different type or size (403), and the signed PUT returned 200;
  - confirm returned READY;
  - the download matched byte for byte, with `Content-Disposition: attachment`, the recorded `Content-Type`, SSE-S3 and a 60 s URL;
  - anonymous GET, anonymous listing and plain HTTP were all 403;
  - another workspace's user got 404 with no URL for download, list and delete;
  - after delete, HeadObject returned 404.
- **Production check, workflows and comments:** a throwaway API script through the same URL, with OWNER, MEMBER and VIEWER in one workspace plus a user in another workspace. **39/39 passed:**
  - **Workflows:**
    - MEMBER adding a status got 403.
    - The OWNER added, renamed and reordered a status.
    - Deleting the only DONE status got 409 `WORKFLOW_CATEGORY_REQUIRED`.
    - To Do → Done got 409 `ILLEGAL_TRANSITION`; after adding To Do → QA Check to the matrix, that move returned 200, and the reverse was still 409.
    - Deleting a status that holds an issue without a target got 400 `MOVE_TARGET_REQUIRED`; with a target, the issue moved to In Review.
    - The board no longer lists the deleted status.
  - **Comments:**
    - OWNER and MEMBER could comment; VIEWER got 403 but could read the list, newest first.
    - Pagination with `limit=1` and the cursor worked.
    - MEMBER could not edit or delete the owner's comment (403) but could edit their own (`editedAt` set); the OWNER deleted the member's comment (204).
    - The other workspace and a non-member got 404.
  - **Audit:** the five `workflow.*` and three `comment.*` actions were present.
  - **Clean-up:** both scripts' workspaces were deleted. The throwaway accounts (`@example.test`) remain, because there is no account deletion yet.
- **Production browser check (2026-11-23, signed-in session on https://nexvia-fs04-jinx.vercel.app, throwaway workspace), passed:**
  - **Workflow:** the editor added QA, moved it above Done, renamed In Review to Code Review and saved a To Do → QA transition. The Kanban board then showed To Do | In Progress | Code Review | QA | Done.
  - **Comment:** a Markdown comment rendered bold, code and a `nofollow` link; the image became a plain link with no `<img>` and no request to its host, and the raw `<img onerror>` was dropped. Editing it showed "(edited)".
  - **Attachment:** a PDF picked in the issue dialog went by presigned PUT from the Vercel origin to the Sydney bucket (200, so the production CORS rule works), was confirmed and listed. Download issued a 60 s URL with `attachment; filename*=UTF-8''…` and returned identical bytes.
  - **Audit and clean-up:** the audit page listed every action. Deleting the workspace removed the S3 object (HeadObject 404).
  - The file was handed to the file input by script, because the pane has no native file picker; everything after that ran the app's own upload code.
- Status: workflows, comments and attachments are **Completed and tested** in production.

### 2026-11-24 — P1: background jobs, notifications, webhooks, reports (BullMQ)

Branch `feat/fs04-jobs`, five commits. Each one passed the full server and client suites, typecheck and build before it was committed.

- **`37814bf` Queue infrastructure.**
  - BullMQ 6.7.8 + ioredis 6.1.0, the same versions as FS-03.
  - New env: `REDIS_URL`, `QUEUE_PREFIX`, `JOBS_ENABLED`.
  - Transactional outbox: migration `domain_events`, `recordEvent` inside the service transaction, dispatch after commit.
  - The `setInterval` stale-upload sweep was replaced by the hourly `hourly-maintenance` scheduler, which also runs outbox reconcile.
  - Reconcile also runs at worker start-up and after a Redis reconnect. See the Neon note under "Design notes".
  - Server tests 88/88 (12 files).
- **`dd0b172` Notifications.**
  - Migration `notifications`.
  - Events: issue assigned, comment on an issue you reported or are assigned, `@email` mention, sprint started/completed for the sprint's assignees.
  - Never sent to the actor. A mention replaces the comment notification for the same person. `(eventId, userId)` is unique, so a retried job adds nothing.
  - API: list (cursor, `unread`), unread count, mark read, mark all read. Another member's notification returns 404.
  - Server 98/98 (13 files).
- **`5def7d6` Webhooks.**
  - Migration `webhooks`; new permission `webhook:manage` (OWNER, ADMIN).
  - Endpoints: CRUD, rotate secret, test ping, delivery log.
  - Delivery: signed `X-Timestamp` / `X-Signature: sha256=…` over `timestamp.body`; 5 attempts with exponential backoff (10 s, doubling); the body is stored so every retry sends the same JSON.
  - Auto-disable after 5 deliveries in a row fail; any success resets the count. Re-enabling is manual and audited.
  - SSRF guard as described in the design notes, including the extra ranges 168.63.129.16/32, 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 and 64:ff9b::/96.
  - The test suite reaches a local receiver through `WEBHOOK_ALLOW_LOOPBACK_TARGETS` (loopback only, refused when `NODE_ENV=production`).
  - Server 160/160 (15 files).
- **`76abd19` Reports.**
  - Migration `sprint_reports`; new permission `report:read` (all roles).
  - Sprint report built on `sprint.completed` from the snapshots, with CSV download.
  - Weekly workspace summary: scheduler `0 0 * * 1` UTC, one job per workspace, upserted per week.
  - Server 168/168 (16 files).
- **`ee3bc6b` Client.**
  - Notification bell in the header.
  - Webhooks settings page (`/w/:slug/settings/webhooks`) with the one-time secret dialog and delivery log.
  - Reports page (`/w/:slug/reports`) with CSV download and weekly summaries.
  - `?issue=<id>` opens an issue on the board. "View report" link on completed sprints. Mention hint under the comment box.
  - Client 55/55 (9 files).
- **Manual check (local dev app, browser):** workers and both schedulers registered on start.
  - A sprint completed through the API produced a report with the expected figures (committed 8 pts / 2 issues, completed 5 / 2, carried over 5 / 1, added after start 2 / 1).
  - The CSV downloaded as `text/csv` with the expected rows.
  - The webhooks page showed the server's refusal of `https://169.254.169.254/latest`.
  - The bell's empty state rendered. No unexpected console errors.
  - Not checked by hand: a live ping to an outside receiver and a notification between two real accounts (both covered by the automated tests).
- **Status:** webhooks and background jobs are **Completed and tested** locally; deployed the same day (next entry).

### 2026-11-24 — P1 deployed: background jobs, notifications, webhooks, reports

- **Merge:** fetched `origin/main` (one new FS-03 docs commit, `473ecfe`), fast-forwarded local `main` to it, then merged `feat/fs04-jobs` with `--no-ff` as `438ed2c`. No conflicts.
- **Tests on the merge commit:** FS-04 server 168/168, FS-04 client 55/55, FS-03 server 111/111, FS-03 client 57/57.
  - FS-03's local `node_modules` predated its BullMQ and hls.js commits. `npm ci` from the lockfiles fixed the "Cannot find package 'bullmq'" and "Failed to resolve import 'hls.js/light'" load errors. No files changed.
  - The first FS-04 server run had two 30 s timeouts (`auth` session state, `workflows` editor). Two clean re-runs followed (83 s each). Recorded as a one-off on this machine, not investigated further.
- **Local smoke test (`docker-compose.prod.yml`) on the volume from the earlier smoke test** (it only had `init`):
  - all six newer migrations applied; health 200;
  - four workers connected (notifications, webhooks, reports, maintenance);
  - `hourly-maintenance` registered (next run on the hour), `weekly-summary` registered (next run Monday 00:00 UTC);
  - all Redis keys under `fs04:`;
  - an `issue.created` outbox row was dispatched and the webhooks worker completed its job;
  - a webhook to `10.0.0.1` was refused;
  - `SIGTERM` gave a clean stop (exit 0).
- **Image:** `ghcr.io/jinxbuilds/nexvia-fs04-api:438ed2caa4cd500e4f297683ee1dd86e980ec0d7` (835 MB locally; it was 790 MB before BullMQ/ioredis). The user pushed it. Checked anonymously: the tag is listed, the index digest `sha256:816d6d77…` equals the local image, and it includes `linux/amd64`.
- **`ca-fs04-api`:**
  - A script added the secrets `redis-url` and `webhook-secret-key`, values never printed, and saved both values in `FS-04/.env.production.local` first.
  - It calls the Azure CLI's Python directly, so `cmd.exe` cannot alter special characters in the secrets.
  - One update set the image, `REDIS_URL`, `WEBHOOK_SECRET_KEY` and `QUEUE_PREFIX=fs04`.
  - Revision `ca-fs04-api--0000002` is healthy with 100 % of the traffic. It applied the four migrations to Neon at 13:40 UTC and logged "background job schedulers registered", with no warnings or errors.
  - `ca-fs03-api` stayed healthy.
- **Frontend:** pushed `main` (`473ecfe..438ed2c`). Vercel served the new bundle about 20 s later.
- **Production check** (`node scripts/check-jobs-prod.mjs`, through https://nexvia-fs04-jinx.vercel.app, throwaway `@example.test` users and workspace): **39/39 passed.**
  - **Webhooks:**
    - The secret is returned on create only, never by GET. MEMBER gets 403.
    - Refused with 400 `UNSAFE_WEBHOOK_URL`: `169.254.169.254`, `10.0.0.1`, `168.63.129.16`, `[::1]`, and plain `http://` in production.
    - A test ping to `https://httpbin.org/post` succeeded (200, 684 ms, 1 attempt). `issue.created` and `sprint.completed` were also delivered with 200.
    - Webhook creation is in the audit log.
  - **Notifications:**
    - The member was notified of the assignment, the `@email` mention (which replaced the comment notification), sprint start and sprint completion.
    - The actor got none. Unread count 2, then mark one read, then mark all read gave 0.
    - Another member's notification and a non-member both got 404.
  - **Sprint report:** 2 issues committed (3 + 5 pts), one more (2 pts) added after start, two moved to Done, completed with the rest going to the backlog. The report showed:
    - committed 8 pts / 2 issues, completed 5 / 2, carried over 5 / 1 (to the backlog), added after start 2 / 1, 3 issues listed;
    - the member downloaded the CSV (`text/csv`, attachment); a non-member got 404;
    - the weekly summaries endpoint returned 200.
  - **Clean-up:** both throwaway workspaces were deleted (204). The three accounts remain, because there is no account deletion yet.
- **Not verified in production:**
  - Redis keys could not be listed from outside the environment (`ca-redis` has internal ingress only). The `fs04:` prefix is verified locally and by configuration.
  - The first `weekly-summary` run is due Monday 30 Nov 00:00 UTC.
  - Auto-disable after 5 failed deliveries was not forced in production (covered by the server tests).
- **Status:** webhooks and background jobs are **Completed and tested** in production.

### 2026-11-25 — P1: billing in test mode (Razorpay; Stripe kept) and plan limits

Branch `feat/fs04-billing`.

- **Provider change.** Stripe onboarding in India is invite-only, so **Razorpay (test mode)** is the demo provider. The Stripe implementation written first is kept behind the same interface (`BILLING_PROVIDER=stripe`) with its own tests; it is not demoed. Documented in `FS-04/README.md`.
- **Data.** One migration `billing`:
  - enums `Plan`, `SubscriptionStatus`, `BillingProvider`;
  - `Subscription`: one per workspace, provider-neutral ids, `lastEventAt` so out-of-order events are ignored;
  - `ProcessedBillingEvent`: provider + event id, for idempotency;
  - `AuditLog.actorId` is now nullable: changes made by provider webhooks are recorded with a system actor.
  - A first, uncommitted Stripe-only migration was undone in the local dev and test databases only (its tables, enums and migration row). Demo data was kept.
- **Plans and limits.**
  - One config module: `server/src/billing/plans.ts`.
  - Creating a project or adding a member over the limit returns **402 `PLAN_LIMIT_REACHED`** with the limit, the current count and a link to the Billing page. The workspace row is locked, so concurrent creates cannot overshoot.
  - **Downgrade:** nothing is deleted. New projects or members above the Free limit are blocked until the workspace is back under the limit or upgrades again.
  - `past_due` keeps Pro while the provider retries the payment.
- **Razorpay.**
  - Setup script `npm run razorpay:setup`: refuses keys that are not `rzp_test_`; finds or creates the Pro plan (INR 999/month, tagged `notes.app=fs04`).
  - Checkout creates the workspace's subscription, or reuses its unpaid one. The page opens checkout.js.
  - The server checks the payment signature (HMAC-SHA256 of `payment_id|subscription_id`, constant-time comparison) and that the subscription belongs to this workspace, then reads it from Razorpay.
  - OWNER-only "Cancel at end of billing cycle" through the API (Razorpay has no customer portal).
  - Webhook `/api/billing/webhook`: `X-Razorpay-Signature` over the raw body; idempotent by `x-razorpay-event-id`; handles `subscription.activated/charged/pending/halted/cancelled/completed` and `payment.failed`.
  - Status mapping: created/authenticated → incomplete, pending → past_due, halted → unpaid, cancelled/completed → canceled.
- **Audit and events.** Every billing change writes an audit row (`entityType=billing`) and a domain event (`billing.subscription_updated`, `billing.payment_failed`, `billing.payment_succeeded`). Workspace webhooks can subscribe to these events.
- **Permissions.** `billing:read` (all roles: plan, status, usage) and `billing:manage` (OWNER: checkout, confirm, cancel, portal). The billing routes are in the cross-tenant suite.
- **Client.**
  - Billing page (`/w/:slug/settings/billing`, sidebar link): plan, status badge, usage bars, plan comparison in the provider's currency.
  - Razorpay Checkout; cancel with a confirmation; notices for a closed payment window or a failed payment.
  - 402 errors on the Projects and Members pages link to the Billing page.
  - The `acme-demo` over-limit note names Razorpay's test card for subscriptions.
- **Env (names only).**
  - Razorpay: `BILLING_PROVIDER`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
  - Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_BASE_URL`.
  - A random webhook secret was generated into `FS-04/.env` (local) and `FS-04/.env.production.local` (production). Neither is committed or printed.
- **Tests.**
  - Server 211/211 (18 files). `billing.test.ts` covers Razorpay: payment and webhook signatures (valid, invalid, replayed), every handled event, out-of-order events, cancel, RBAC, tenant isolation, limits at the boundary, downgrade and env checks. `billing-stripe.test.ts` covers Stripe.
  - Client 68/68 (10 files).
  - Provider APIs are faked; signature checks and event mapping are real.
- **Not done yet.** `npm run razorpay:setup` against the account fails: the key pair is valid (Payments API 200), but the Plans API answers 401 because **Subscriptions is not enabled** on the Razorpay account. Until it is, there is no plan, no local test checkout, no deployment and no dashboard webhook.
- **Status:** **Implemented, tested with fixtures; not yet run against Razorpay.** (Deployed and verified 2026-11-27, next entry.)

### 2026-11-27 — P1 deployed: billing (Razorpay test mode)

- **Razorpay setup.** After Subscriptions was enabled on the account, `npm run razorpay:setup` created the Pro plan `plan_U53nN008Wqqf4q` (INR 999/month). Before deploying, the real API calls were checked once with a throwaway subscription (create, fetch, cancel); it was cancelled.
- **Deploy 1.** `feat/fs04-billing` merged into `main` as `0bc6863` (`--no-ff`) and pushed. Image `ghcr.io/jinxbuilds/nexvia-fs04-api:0bc6863…` (866 MB). `ca-fs04-api` got the secrets `razorpay-key-id`, `razorpay-key-secret`, `razorpay-webhook-secret` (values never printed) and `BILLING_PROVIDER=razorpay`. Revision `--0000003` applied the `billing` migration to Neon and became healthy.
- **Scripted production check** (`node scripts/check-billing-prod.mjs`, throwaway `@example.test` users and workspace): **18/18 passed**.
  - Overview: Razorpay, Free, configured, INR 999. 3rd project on Free: 402 `PLAN_LIMIT_REACHED` with the upgrade link.
  - ADMIN reads billing; checkout, cancel and confirm by a non-OWNER: 403. Outsider: 404.
  - OWNER checkout: test key id and a real subscription id, no key secret in the response; an abandoned checkout reuses it. Forged payment signature: 400, plan stays Free.
  - Webhooks straight to Azure: unsigned or forged 400; signed with the production secret 200 (unknown subscription ignored); replay recognised as a duplicate.
  - Clean-up: workspace deleted, throwaway Razorpay subscription cancelled.
- **Dashboard webhook** (created by the user, Test Mode): URL straight to `ca-fs04-api` (not through Vercel), the production secret, 11 active events (the seven handled ones plus `subscription.authenticated`, `paused`, `resumed` and others, which are acknowledged and ignored).
- **Real checkout** (user in the browser pane, as the acme-demo OWNER, test card 4718 6091 0820 4366): subscription `sub_U54HJIqBoOOwnX`. The payment check after Checkout switched acme-demo to Pro/active at 04:35 UTC (audit `billing.checkout_confirmed`, owner).
- **Real webhook deliveries** (all verified, applied once, audited with the system actor, domain events written):
  - 04:46 `subscription.charged` ("Charge this now"): period end moved forward, `billing.payment_succeeded`.
  - 04:47 `payment.failed`: Razorpay refused a second one-off charge ("Mandate debit not as per frequency"). **Bug found:** it set acme-demo to `past_due` while Razorpay still reported the subscription active.
  - 04:55 `subscription.charged`: back to active, period end 26 Mar 2027.
- **Fix** (`6f113eb`, branch `fix/fs04-razorpay-payment-failed`): Razorpay payment events now only record the payment; on `payment.failed` the subscription is re-read from Razorpay and that state applied. Stripe unchanged. New `npm run billing:reconcile -- <slug>` (re-reads the subscription from the provider and applies it through the normal update path, audited as `billing.reconciled`). Server 212/212, client 68/68. Image `6f113eb…`, revision `--0000004` healthy, 100 % traffic.
- **Reconcile of acme-demo** (production DB and keys, values not printed): Razorpay reports `active`, paid_count 2, period end 26 Mar 2027; acme-demo was already Pro/active (the 04:55 webhook had corrected it), so nothing changed and no audit row was needed. **acme-demo: Pro, active, renews 26 Mar 2027.**
- **Note for checks:** `node-postgres` reads Prisma's timezone-less timestamps as local time (IST), 5 h 30 min off. Read them as UTC (`types.setTypeParser(1114, v => v + "Z")`) when querying directly.
- **Not verified in production:** cancel at end of cycle and the return to Free on `subscription.cancelled` (covered by the tests; left for the demo so acme-demo stays on Pro); `subscription.pending`/`halted` from a failed renewal (tests only).
- **Status:** billing is **Completed and tested** in production (Razorpay test mode).

### 2026-11-27 — Billing: ignore Razorpay events from other apps on the shared account

FS-03 and FS-04 share one Razorpay test account, so the FS-04 webhook also receives FS-03's events.

- **Gaps found while adding the test** (not seen in production):
  - a `subscription.*` event for another app's subscription whose notes carried an FS-04 workspace id would have been applied to that workspace;
  - a `payment.failed` whose notes named an FS-04 workspace would have been recorded there.
- **Fix:** a subscription's `notes.workspaceId` is trusted only when `notes.app = "fs04"`. Payment notes are never trusted: a payment belongs to FS-04 only through one of its stored subscriptions (directly or via the subscription's invoice). Foreign subscriptions are never fetched from Razorpay. Anything else is acknowledged with 200 and logged ("billing event does not belong to a known workspace"); unhandled types such as `order.paid` and `payment.captured` are acknowledged as unhandled.
- **Test:** `billing.test.ts` › "events from other apps on the shared Razorpay account (FS-03)": an FS-03 course order, a payment with spoofed FS-04 notes, an invoice of a foreign subscription, a foreign `subscription.halted` carrying an FS-04 workspace id, `order.paid` and `payment.captured`. All return 200, nothing changes, no audit rows. Server 213/213, client 68/68.
- **Status:** **Completed and tested** locally; not deployed yet.

### 2026-11-27 — CI/CD: GitHub Actions test, build, push and deploy

- **Workflow:** `.github/workflows/fs04-ci.yml`, path-filtered to `FS-04/**`. Pull requests and pushes: `npm ci`, typecheck, server tests (Postgres 16 + Redis 7 service containers), client tests, builds. Push to `main` after both pass: build the server image, push `ghcr.io/jinxbuilds/nexvia-fs04-api:<commit sha>` with `GITHUB_TOKEN`, `az containerapp update` on `ca-fs04-api`, then poll `/api/health`. Concurrency groups per project; the deploy group never cancels a running deploy. Vercel still deploys the frontend.
- **Azure login:** OIDC, no stored passwords. User-assigned managed identity `id-gh-deploy` (`rg-nexvia`) with one federated credential for this repo's `main` branch. Custom role `Nexvia Container App Deployer` (containerApps read/write, revisions read, jobs read/write, `managedEnvironments/join/action`; no `listSecrets`), assigned only on `ca-fs04-api`, `ca-fs03-api` and `job-fs03-transcode`. Repo secrets: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`. The identity and its role are shared by both projects' workflows.
- **ghcr:** the packages were first pushed by hand and were not linked to a repository, so `GITHUB_TOKEN` could not push. Fixed by giving `nexvia-internship` Write under each package's "Manage Actions access"; verified with `gh api user/packages/container/<package>`.
- **Problems found and fixed:**
  - First PR runs never started: `paths` and `paths-ignore` cannot be used on the same event. Fixed in `1d404d0` with a negated pattern in `paths` (documentation changes do not redeploy).
  - First `main` runs failed at Azure login (`AADSTS700213`): GitHub presents the subject with the owner and repository ids (`repo:jinxbuilds@<id>/nexvia-internship@<id>:ref:refs/heads/main`), not the plain form. The credential subject was updated to that value and the failed jobs re-run. The ids are stable across repository renames.
  - `listSecrets` was not needed by `az containerapp update`; the role was not widened.
- **Proof:** PR run (tests and builds, deploy skipped): https://github.com/jinxbuilds/nexvia-internship/actions/runs/45957390571. Merge of PR 1 into `main` (`fd6ef13`, merge commit); run attempt 2 after the credential fix: https://github.com/jinxbuilds/nexvia-internship/actions/runs/45958005038. The first attempt tested and pushed the image, then failed at Azure login (see above).
- **Result:** `ca-fs04-api` run `fd6ef135a76f334b24e54ae2fad345516e6823b7`; the image tag exists in ghcr; `/api/health` returns 200 after the deploy.
- **Status:** **Completed and tested.**

### 2026-11-27 — Submission documentation

- **Added:** `FS-04/README.md` (overview, feature table with these status labels, architecture and ER diagrams in Mermaid, stack and deviations, local setup, environment variable names, API overview, testing, performance numbers from this log, deployment, CI/CD with OIDC, role scoping and the run links above, known limitations); `FS-04/docs/openapi.yaml`; `FS-04/docs/test-results.md`; `FS-04/docs/presentation.md`; `FS-04/screenshots/`. At the repository root: `README.md` (index of both projects), `docs/reflection-template.md` (prompts only) and `tools/screenshots/` (capture script).
- **Checks:** all four test suites, typecheck and build re-run on 2026-11-27 (counts in `FS-04/docs/test-results.md`); both OpenAPI files pass `redocly lint` (valid, warnings only: missing operationIds and some 4XX responses); the Mermaid diagrams in both READMEs were parsed and rendered with Mermaid 11 in Edge.
- **OpenAPI scope:** full request and response schemas for the main resources, summary level (path, method, permission, common responses) for the rest, as stated at the top of the file.
- **Screenshots:** captured by `tools/screenshots/capture.mjs` against the **local** dev servers with the seeded demo data (not the production site), signed in through the real login form; the password is read from the git-ignored env file and never written down. The seed has no sales or reports, so those pages (revenue dashboard, sprint reports) were left out rather than shown empty. Production screenshots can be taken with `--production`.
- **Not done:** the reflection is left to the intern; the submission "Notes for Reviewer" text is kept out of the repository because it names demo accounts next to a password that is added by hand.
- **Status:** **Completed and tested** (documentation; claims checked against this log).
