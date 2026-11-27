# Screenshot capture

Captures the screenshots used in `FS-04/README.md` and `FS-03/README.md`. It drives the Microsoft Edge that is already installed (no browser download), signs in through the real login form with the seeded demo accounts, and only navigates: nothing is created, changed or deleted.

```powershell
cd tools/screenshots
npm install
node capture.mjs                   # both projects, against the local dev servers
node capture.mjs fs04              # one project
node capture.mjs all --production  # against the deployed apps
```

Local mode expects the dev servers and seeded databases from each project's README (API on 4000 / 4100, client on 5173 / 5174). The demo password is read from `SEED_USER_PASSWORD` in the project's git-ignored `FS-0x/.env` (or `FS-0x/.env.production.local` with `--production`); it is typed into the login form and never printed or written to a file. Output goes to `FS-0x/screenshots/`.
