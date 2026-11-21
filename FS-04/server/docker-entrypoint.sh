#!/bin/sh
# Container start: apply pending migrations, then hand PID 1 to the API process.
set -eu

echo "Applying database migrations"
# Migrations need a direct (non-pooled) connection when the database sits behind a pooler
# such as Neon's; fall back to DATABASE_URL when no separate direct URL is configured.
DATABASE_URL="${DIRECT_DATABASE_URL:-$DATABASE_URL}" ./node_modules/.bin/prisma migrate deploy

echo "Starting API"
exec node dist/server.js
