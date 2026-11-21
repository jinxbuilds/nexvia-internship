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
mirroring the Vercel rewrite, so the session cookie is first-party.

## Configuration and deployment (Vercel)

- **API base URL:** `VITE_API_BASE_URL` (build time, see `.env.example`). Leave it empty: the
  client then calls `/api` on its own origin, which the dev proxy or the Vercel rewrite forwards
  to the API. A different origin would need CORS and cross-site cookies on the server.
- **`vercel.json`:** rewrites `/api/*` to the backend and sends every other path to `index.html`
  (SPA fallback; existing static files are served first).
- **Placeholder (must change before deploying):** the backend host in `vercel.json`
  (`REPLACE-WITH-FS04-API-HOST...`) is not a real address. Replace it with the Azure Container
  Apps URL once the API is deployed. A static `vercel.json` cannot read environment variables in
  rewrites, and `vercel.ts` was not used: its docs do not mark it generally available, its helpers
  need the extra `@vercel/config` package, and environment variables in rewrite destinations are
  not documented.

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
