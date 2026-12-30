# Backend image, shared by api-1, api-2, worker, automation and init (P0.6).
# Build context is the repository root (npm workspaces), e.g.:
#   docker build -f backend/Dockerfile .
#
# The image contains the compiled backend (API, worker, seed) and the compiled automation service;
# each Compose service picks its entry point through `command`.

FROM node:20-bookworm-slim AS base
# Prisma's query engine needs OpenSSL.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ---- build: full install (with dev dependencies) + TypeScript compile ----
FROM base AS build
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY automation/package.json automation/
COPY app/package.json app/
RUN npm ci --workspace=backend --workspace=automation
COPY tsconfig.base.json ./
COPY backend backend
COPY automation automation
RUN npm run db:generate -w backend \
 && npm run build -w backend \
 && npm run build -w automation

# ---- prod-deps: production dependencies only, with the generated Prisma client ----
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY automation/package.json automation/
COPY app/package.json app/
RUN npm ci --omit=dev --workspace=backend --workspace=automation
COPY backend/prisma backend/prisma
RUN cd backend && npx prisma generate

# ---- runtime ----
FROM base AS runtime
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=prod-deps /app/package.json package.json
COPY --from=prod-deps /app/backend/package.json backend/package.json
COPY --from=prod-deps /app/automation/package.json automation/package.json
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/automation/dist automation/dist
COPY backend/prisma backend/prisma

# Shared uploads volume mount point (written by the API, served by Nginx). Created here so a named
# volume inherits the non-root owner on first use.
RUN mkdir -p /uploads && chown node:node /uploads
USER node
WORKDIR /app/backend
EXPOSE 3000
CMD ["node", "dist/src/server.js"]
