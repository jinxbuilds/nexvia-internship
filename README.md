# Nexvia Internship — FS-04 and FS-03

Two independent full-stack projects built for the Nexvia internship (brief: [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md)). They share no code, dependencies, environment files, tests or deployments; they only share a cloud account, a Redis container and a Razorpay test account (isolated by key prefix and by tagging).

| | FS-04 — Multi-Tenant SaaS Project Management | FS-03 — Learning Management System with Live Classes |
|---|---|---|
| What it is | Workspaces with roles, Kanban boards and sprints, audit log, webhooks, notifications, billing with plan limits | Courses with video (adaptive HLS), quizzes, payments, certificates, live classes with chat, revenue dashboards, admin course management and a manual payout ledger |
| Live app | https://nexvia-fs04-jinx.vercel.app | https://nexvia-fs03.vercel.app |
| API health | [`/api/health`](https://ca-fs04-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io/api/health) | [`/api/health`](https://ca-fs03-api.salmonsea-d02a89f1.southeastasia.azurecontainerapps.io/api/health) |
| README | [FS-04/README.md](FS-04/README.md) | [FS-03/README.md](FS-03/README.md) |
| Status log | [FS-04/DEVELOPMENT_LOG.md](FS-04/DEVELOPMENT_LOG.md) | [FS-03/DEVELOPMENT_LOG.md](FS-03/DEVELOPMENT_LOG.md) |
| API spec | [openapi.yaml](FS-04/docs/openapi.yaml) | [openapi.yaml](FS-03/docs/openapi.yaml) |
| Test results | [test-results.md](FS-04/docs/test-results.md) | [test-results.md](FS-03/docs/test-results.md) |
| Presentation outline | [presentation.md](FS-04/docs/presentation.md) | [presentation.md](FS-03/docs/presentation.md) |
| Screenshots | [FS-04/screenshots](FS-04/screenshots) | [FS-03/screenshots](FS-03/screenshots) |
| Tests (latest run, 2026-11-28) | server 213, client 68 | server 177, client 91 |

The frontends are on Vercel, the APIs and workers on Azure Container Apps (southeastasia), Postgres on Neon, files and video on AWS (S3 in Sydney, CloudFront), live classes on LiveKit Cloud, and payments on Razorpay in **test mode**. Demo accounts are in the submission notes; no passwords are stored in this repository.

## Reading order

1. The project README for what was built, the architecture and ER diagrams, setup, and known limitations.
2. The development log for the status of every feature (**Completed and tested**, **Implemented, not tested**, **Partially implemented**, **Planned**) and the dated record of what was done and checked.
3. `docs/test-results.md` for the automated test counts and the production checks.

## Deviations from the brief

Where the brief contradicts itself, the more convenient option was chosen and documented in the project README.

- **FS-04 backend:** the brief lists Node/Express/Prisma but also Django REST Framework and Celery. Built with Node + Express + Prisma and BullMQ in place of Celery.
- **Payments:** Stripe onboarding in India is invite-only, so both projects use **Razorpay in test mode**. FS-04 keeps a complete Stripe implementation behind the same billing interface (tested with fixtures, not demoed); FS-03 has no Stripe code.
- **Hosting:** Azure Container Apps (Azure for Students) for backends; the AWS account's policy only allows regional services in Sydney, so S3 is in ap-southeast-2.
- **FS-03 live chat** uses LiveKit's built-in chat and is not stored.

## Repository layout

```
nexvia-internship/
├── README.md                    this file
├── docs/
│   ├── PROJECT_BRIEF.md         the brief, verbatim
│   └── reflection-template.md   prompts for the individual reflection
├── tools/screenshots/           script that captures the README screenshots
├── .github/workflows/           fs04-ci.yml, fs03-ci.yml (path-filtered CI/CD)
├── FS-04/                       Multi-Tenant SaaS Project Management
│   ├── README.md  DEVELOPMENT_LOG.md  docker-compose.yml  .env.example
│   ├── docs/        openapi.yaml, test-results.md, presentation.md
│   ├── screenshots/
│   ├── scripts/     production check scripts
│   ├── server/      Express + Prisma + BullMQ
│   └── client/      React + TypeScript + Vite
└── FS-03/                       Learning Management System with Live Classes
    └── (same layout; server/ also holds the FFmpeg transcode worker)
```

## CI/CD

Each project has its own GitHub Actions workflow ([FS-04](.github/workflows/fs04-ci.yml), [FS-03](.github/workflows/fs03-ci.yml)), triggered only by changes under that project's folder. Pull requests run typecheck, tests (against real Postgres and Redis service containers) and builds. A push to `main` builds the server image, pushes it to GitHub Container Registry and deploys to Azure Container Apps, authenticating with **OIDC** (no stored Azure password) through a managed identity whose custom role is limited to the three container resources it deploys. The details, run links and problems found are in each project's README under "CI/CD".

## Running locally

Each project is self-contained: `docker compose up -d`, copy or generate `.env`, `npm run db:deploy`, `npm run db:seed`, then `npm run dev` in `server/` and `client/`. Exact commands, ports and environment variable names are in [FS-04/README.md](FS-04/README.md#local-setup) and [FS-03/README.md](FS-03/README.md#local-setup).

## AI assistance

Developed with Claude Code as a pair-programming assistant. I defined the architecture decisions, reviewed and approved every change and commit, ran the deployments, and verified the production checks.
