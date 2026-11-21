# FS-04 client

React 19 + TypeScript (strict) + Vite, Tailwind 4, React Router, TanStack Query,
React Hook Form + Zod, dnd-kit. Every screen uses the real FS-04 API.

## Run locally

1. Start Postgres/Redis and the API (see `../server`): `docker compose up -d` in `FS-04`,
   then `npm run dev` in `FS-04/server` (port 4000). Optionally `npm run db:seed` for demo data.
2. In this folder:

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The Vite dev server proxies `/api` to `http://localhost:4000`,
mirroring the planned Vercel rewrite, so the session cookie is first-party.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 5173 |
| `npm run build` | Type-check, then production build to `dist/` |
| `npm test` | Vitest + React Testing Library (MSW intercepts fetch inside tests) |
| `npm run typecheck` | `tsc --noEmit` |

## Structure

- `src/api/`: fetch wrapper (`credentials: "include"`), typed endpoints, query keys.
- `src/auth/`: session provider (`/api/auth/session`) and route guards.
- `src/workspace/`: workspace shell (header, switcher, sidebar) and permission context.
- `src/board/`: Kanban board, move planning (`moveLogic.ts`), optimistic move mutation.
- `src/pages/`: one component per route.
- `src/test/`: test setup, MSW server, fixtures, page-level tests.
