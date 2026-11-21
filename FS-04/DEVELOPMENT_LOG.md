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
| Auth: register / login / logout / me | Completed and tested | argon2id, HS256 JWT in an httpOnly SameSite=Lax cookie (Secure in production), rate limit on register/login. |
| Workspaces, members, roles | Completed and tested | Adding a member = adding an already-registered user by email (see deviations). |
| RBAC middleware + single permission map | Completed and tested | `src/auth/permissions.ts`; each route declares its permission in its `*.routes.ts`. |
| Tenant-scoped Prisma client extension | Completed and tested | `src/lib/tenant-prisma.ts`, exposed as `req.ctx.db`. |
| Projects (with default workflow + default board) | Completed and tested | |
| Boards (CRUD + column view) | Completed and tested | KANBAN shows all issues not in a completed sprint; SCRUM shows the active sprint. |
| Default workflow (read) | Completed and tested | To Do → In Progress → In Review → Done, 7 allowed transitions. |
| Issues CRUD, keys (`PROJ-42`), fractional rank | Completed and tested | |
| Move issue between statuses (409 on illegal transition) + reorder | Completed and tested | Audit entry written in the same transaction. |
| Move issue between sprints / backlog | Completed and tested | |
| Sprints: CRUD, start (one active per project), complete (carry over) | Completed and tested | One-active rule also enforced by a partial unique index. |
| Audit log (write + read endpoint) | Completed and tested | Before/after JSON of changed fields only. |
| Vitest + Supertest suites incl. cross-tenant isolation | Completed and tested | 49 tests, real Postgres (`fs04_test`). |
| Faker seed | Completed and tested | Run manually twice against `fs04_dev`; not part of the automated suite. |
| React client (login, workspace switcher, Kanban with dnd-kit) | Planned | `client/` is empty. |

### P1 — remaining brief milestones

| Feature | Status |
|---|---|
| Kanban drag-and-drop UI (dnd-kit, optimistic update with rollback) | Planned |
| Custom workflows (edit statuses/transitions) | Planned |
| Comments | Planned |
| Attachments (S3) | Planned |
| Invitations (email invite flow; model `Invitation`) | Planned |
| Webhooks (HMAC-SHA256, retries with backoff, delivery log) — BullMQ | Planned |
| Background jobs: notifications, sprint reports — BullMQ | Planned |
| Stripe Billing in test mode + plan limits (Free: 2 projects, 5 members) | Planned |
| Dockerfiles + GitHub Actions (test + deploy) | Planned |
| FS-04 README (setup, architecture, deviations), OpenAPI, diagrams | Planned |

### P2 — extras if time remains

| Feature | Status |
|---|---|
| Real-time board updates (SSE/WebSocket) | Planned |
| Issue search across projects, saved filters | Planned |
| Burndown chart from audit data | Planned |

---

## Deviations from the brief (to be repeated in FS-04/README.md)

1. **Backend framework:** the brief's tool list says Node.js/Express/Prisma, but milestones 2 and 5 mention Django REST Framework and Celery. We use **Node.js + Express + Prisma**. "Permissions per role" is an Express RBAC middleware; Celery's role will be filled by **BullMQ + Redis**. Reason: one language across both projects, and Celery has no official Windows support.
2. **Members in P0:** owners and admins add *already registered* users by email. The invitation flow (Invitation model, email link) is P1.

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

## Known limitations / issues

- **Rank ties:** two clients inserting between the same two cards at the same moment can produce equal ranks. Lists tie-break on `id`, and the next reorder fixes it. Rebalancing is not implemented.
- **pg deprecation warning in tests:** pg 8.23 warns "Calling client.query() when the client is already executing a query". The stack trace shows it comes from inside `@prisma/adapter-pg` (parallel relation loads inside an interactive transaction), not from our code. It is harmless with pg 8. Re-check when upgrading Prisma or pg.
- **`npm audit`:** reports 3 high-severity findings, all one chain: `prisma` CLI → `@prisma/config` → `effect` (ReDoS in `Schema.TemplateLiteral`). It is a dev dependency used only by the CLI, not in the server runtime. The suggested `audit fix --force` would downgrade to Prisma 6, which conflicts with the pinned Prisma 7, so it was not applied. Re-check on the next Prisma 7 patch release.
- **Interactive transactions:** the default Prisma timeout (5 s) applies. This is fine for current workloads.
- **CSRF:** for now, protection relies on the `SameSite=Lax` cookie plus JSON-only endpoints. A CSRF token is not implemented.

---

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

**Next**
- React client: auth pages, workspace switcher, and a Kanban board with dnd-kit and optimistic moves.
- P1 backend: custom workflows, comments, attachments, invitations, BullMQ jobs, Stripe.
