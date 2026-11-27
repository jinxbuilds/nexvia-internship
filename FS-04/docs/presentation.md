# FS-04 — 10-minute presentation outline

Multi-tenant SaaS project management. Timings add up to 10:00. Every claim is backed by the [README](../README.md), [test results](test-results.md) or the [development log](../DEVELOPMENT_LOG.md).

## 1. Problem (1:00)

- Teams need a shared place to plan work (boards, sprints, comments, files), and a SaaS vendor serves many companies from one deployment.
- The hard parts are not the board: they are **keeping each customer's data strictly separate**, **controlling who can do what**, **doing slow work in the background reliably**, and **charging for plans**.
- Brief scope: workspaces and roles, projects and Kanban, sprints, audit log, webhooks and notifications, billing with plan limits, tests, CI/CD.

## 2. Design (3:00)

- **Stack:** Node.js, Express 5, Prisma 7 on Postgres, BullMQ on Redis, React + Vite. Deviation: the brief names both Node and Django/Celery; chose Node and BullMQ (one language across both projects).
- **Architecture slide:** the Mermaid diagram from the README (Vercel → rewrite → Azure Container Apps → Neon / Redis / S3 / Razorpay).
- **Tenant isolation in three layers:** 404 for non-members; a tenant-scoped Prisma client that adds `workspaceId` to every query; compound foreign keys so the database itself rejects cross-workspace links. Cross-tenant requests return 404, never 403, so ids are not confirmed to exist.
- **One permission map** (OWNER, ADMIN, MEMBER, VIEWER); each route declares its permission as data, so the tests can enumerate every route.
- **Kanban moves:** validated against the project's workflow (409 on an illegal move), optimistic update with rollback in the UI, audit entry in the same transaction.
- **Events:** a transactional outbox (`DomainEvent`) so a change, its audit row and its event commit together; jobs are enqueued after commit.

## 3. Demo (2:00)

Use the live site with the seeded accounts (credentials come from the submission notes).

1. Sign in as the `acme-demo` OWNER; open the board; drag a card to an allowed column, then try an illegal move and show the rollback and the audit entry.
2. Show the role-aware UI: sign in as the VIEWER and the same board is read-only.
3. Backlog and sprints; a sprint report.
4. Webhooks page: a test ping and the delivery log.
5. Billing: `acme-demo` is over the Free limit on purpose, so a third project is refused with an upgrade prompt; show the Razorpay test checkout (test card only, no real money).

## 4. Challenges (2:00)

- **Stripe was not available** (onboarding in India is invite-only). Built billing behind a provider interface; Razorpay is the demo, Stripe stays implemented and tested with fixtures. Webhooks are verified on the raw body and applied once per event id.
- **Free-tier limits shaped the design.** Neon free suspends when idle and has a monthly compute budget, so nothing polls the database on a short timer; recovery after a Redis outage runs at start-up, on reconnect and hourly. A test fails if any scheduler repeats more often than hourly.
- **Webhook safety:** an SSRF guard that resolves the host, rejects private and metadata addresses, then connects to the vetted IP (so DNS rebinding cannot swap it) and refuses redirects.
- **Prisma 7 changes:** no `$use` middleware, so tenant scoping became a client extension; driver adapter required.
- **Cloud policy surprises:** the AWS account only allowed services in Sydney (so S3 is in ap-southeast-2); the GitHub OIDC subject for Azure login contains owner and repo ids (`AADSTS700213` until fixed).

## 5. Results (1:30)

- **213 server tests and 68 client tests passing** (18 + 10 files), including a suite that calls every workspace route with another workspace's ids and gets 404.
- Production checks through the live URL: 23/23 (first deployment), 23/23 (attachments), 39/39 (webhooks and jobs), 18/18 (billing).
- CI/CD live: pull requests run typecheck, tests (real Postgres and Redis) and builds; a merge to `main` builds the image, pushes it to ghcr and deploys to Azure using OIDC with a role limited to three resources.
- Honest numbers: image 790 MB, local cold start about 2.2 s (no load tests were run).

## 6. Next steps (0:30)

- Email invitations and email notifications (currently members are added by email if registered; notifications are in-app).
- Real-time board updates, cross-project search, burndown chart.
- Route-level code splitting, a CSRF token, per-workspace storage quota.
- Separate worker app and Redis persistence if the budget allows.

## Questions to be ready for

- Why 404 and not 403 across tenants? (Do not confirm that another workspace's ids exist.)
- What if code forgets the tenant filter? (The database's compound foreign keys still reject cross-workspace links; the guard test fails when a route is not in the isolation suite.)
- Why is Stripe code in the repo if it is not demoed? (It satisfies the brief's billing design behind one interface and is tested with fixtures; Razorpay is the only provider exercised against a real account.)
