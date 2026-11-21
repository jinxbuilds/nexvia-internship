# FS-04 API production image.
# Build context: FS-04/server.

# ---- build: full dependencies, Prisma client, TypeScript compile ----
FROM node:26-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npx prisma generate && npm run build

# ---- runtime: production dependencies only, non-root ----
FROM node:26-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# The Prisma client is already compiled into dist, so the project's postinstall
# (`prisma generate`) is skipped. @prisma/engines is then rebuilt on its own: its
# script downloads the schema engine that `prisma migrate deploy` needs, and it is
# the only dependency script approved in package.json "allowScripts".
RUN npm ci --omit=dev --ignore-scripts \
  && npm rebuild @prisma/engines \
  && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

USER node
ENV PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
