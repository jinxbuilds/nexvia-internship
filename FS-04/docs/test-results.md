# FS-04 — Test results

Two kinds of evidence, kept apart: **re-run on 2026-11-28** (automated suites run again for this document) and **recorded in the log** (scripted production checks, with the date they were run). Status labels follow [DEVELOPMENT_LOG.md](../DEVELOPMENT_LOG.md).

## Automated suites (re-run 2026-11-28, local)

| Package | Command | Result |
|---|---|---|
| server | `npm test` (Vitest + Supertest, real Postgres `fs04_test` and Redis) | **213 passed, 0 failed**, 18 files |
| client | `npm test` (Vitest + React Testing Library + MSW) | **68 passed, 0 failed**, 10 files |
| server | `npm run typecheck`, `npm run build` | clean |
| client | `npm run typecheck`, `npm run build` | clean |

Environment: Windows 11, Docker Desktop (Postgres 16, Redis 7), Node.js 26. The suite refuses to run if `TEST_DATABASE_URL` equals `DATABASE_URL`. The same suites run in GitHub Actions on every pull request and push (see the README's CI/CD section).

### Server, per file

| File | Tests | Passed |
|---|---|---|
| `attachments-s3.test.ts` | 5 | 5 |
| `attachments.test.ts` | 8 | 8 |
| `auth.test.ts` | 11 | 11 |
| `billing-stripe.test.ts` | 12 | 12 |
| `billing.test.ts` | 33 | 33 |
| `comments.test.ts` | 5 | 5 |
| `issues.test.ts` | 11 | 11 |
| `notifications.test.ts` | 10 | 10 |
| `projects-boards.test.ts` | 7 | 7 |
| `queue.test.ts` | 7 | 7 |
| `rbac.test.ts` | 4 | 4 |
| `reports.test.ts` | 8 | 8 |
| `sprints.test.ts` | 4 | 4 |
| `ssrf.test.ts` | 49 | 49 |
| `tenant-isolation.test.ts` | 7 | 7 |
| `webhooks.test.ts` | 13 | 13 |
| `workflows.test.ts` | 9 | 9 |
| `workspaces-members.test.ts` | 10 | 10 |
| **Total (18 files)** | **213** | **213** |

### Client, per file

| File | Tests | Passed |
|---|---|---|
| `attachments.test.tsx` | 8 | 8 |
| `auth.test.tsx` | 5 | 5 |
| `billing.test.tsx` | 13 | 13 |
| `board.test.tsx` | 6 | 6 |
| `comments.test.tsx` | 7 | 7 |
| `moveLogic.test.ts` | 6 | 6 |
| `notifications.test.tsx` | 5 | 5 |
| `reports.test.tsx` | 6 | 6 |
| `webhooks.test.tsx` | 5 | 5 |
| `workflow.test.tsx` | 7 | 7 |
| **Total (10 files)** | **68** | **68** |

### What the key suites prove

- `tenant-isolation`: every workspace route, called with another workspace's slug, with another workspace's ids under one's own slug, and with another workspace's ids in request bodies, returns **404**; the other workspace's data is unchanged afterwards; a guard test fails if a route is added and not covered; the tenant-scoped Prisma client scopes reads, updates, deletes and creates; compound foreign keys reject cross-workspace links at database level.
- `rbac`: the permission map and an HTTP matrix of four roles against the main actions.
- `ssrf` and `webhooks`: private, loopback, link-local, Azure platform and encoded addresses are refused; delivery connects to the vetted (pinned) IP, does not follow redirects and times out; HMAC signature, retries with backoff, auto-disable after repeated failures.
- `billing` and `billing-stripe`: signature checks, raw-body webhook verification, idempotency by event id, plan limits (402), and that events belonging to FS-03 on the shared Razorpay account are acknowledged and ignored. Stripe is tested with fixtures only.
- `attachments` and `attachments-s3`: presigned URL shape, size and content checks, uploader-only upload, clean-up on delete.
- `queue`: events are written with the change and dispatched after commit (nothing is written on rollback); reconcile re-dispatches undispatched events exactly once; schedulers register once however many replicas start and never repeat more often than hourly (the Neon free-tier constraint).

## Production checks (recorded in the log)

Scripts in [`../scripts/`](../scripts) call the deployed app through the Vercel URL using throwaway `@example.test` accounts and workspaces. Nothing here was re-run for this document.

| Date | What | Result |
|---|---|---|
| 2026-11-21 | First deployment: auth and cookie flags, rate-limit key, workspaces, projects, workflow, issues, illegal move **409**, sprints, members, cross-tenant requests **404** | 23/23 passed |
| 2026-11-23 | Attachments in production with S3 (`check-attachments-aws.mjs`, through the Vercel rewrite) | 23/23 passed |
| 2026-11-23 | Browser check, signed-in session, throwaway workspace | passed (see log) |
| 2026-11-24 | Webhooks, notifications and background jobs (`check-jobs-prod.mjs`), including a delivered test ping and `issue.created` / `sprint.completed` events | 39/39 passed |
| 2026-11-27 | Billing (`check-billing-prod.mjs`) | 18/18 passed |
| 2026-11-27 | CI/CD: pull-request run and the `main` run after merge; deployed image tag equals the merge commit; `/api/health` 200 | Completed and tested |

CI run links: [pull request run](https://github.com/jinxbuilds/nexvia-internship/actions/runs/45957390571), [`main` run, attempt 2](https://github.com/jinxbuilds/nexvia-internship/actions/runs/45958005038) (attempt 1 tested and pushed the image, then failed at Azure login; fixed and re-run, see the README).

## Not tested

- A real Razorpay Checkout in a browser is covered by the billing page's component tests with Checkout mocked, plus scripted signature checks.
- The weekly summary job has tests but has not yet run in production (first run is a Monday 00:00 UTC).
- Stripe billing runs against fixtures only, not against a Stripe account.
- No load or latency tests; the only performance figures are the local image-size and cold-start numbers in the README.
