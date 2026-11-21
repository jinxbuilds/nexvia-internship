#!/bin/sh
# Container start: apply pending migrations, then hand PID 1 to the API process.
set -eu

echo "Applying database migrations"
./node_modules/.bin/prisma migrate deploy

echo "Starting API"
exec node dist/server.js
