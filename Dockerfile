# syntax=docker/dockerfile:1
#
# Images for web, api and worker (block B02, decision T14; @guestit/backend since B07). One file, one
# target per artefact:
#   docker build --target api    --build-arg COMMIT_SHA=$(git rev-parse HEAD) -t guestit-api:$(git rev-parse HEAD) .
#   docker build --target worker --build-arg COMMIT_SHA=$(git rev-parse HEAD) -t guestit-worker:$(git rev-parse HEAD) .
#   docker build --target web    --build-arg COMMIT_SHA=$(git rev-parse HEAD) -t guestit-web:$(git rev-parse HEAD) .
# Base images are pinned (docs/engineering/TOOLCHAIN.md); Node equals .nvmrc.

ARG NODE_IMAGE=node:26.13.1-alpine3.24
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine3.24

# ---------------------------------------------------------------- manifests
FROM ${NODE_IMAGE} AS manifests
WORKDIR /repo
COPY package.json package-lock.json .npmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/observability/package.json packages/observability/
COPY packages/backend/package.json packages/backend/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

# ---------------------------------------------------------------- build
FROM manifests AS build
# Install scripts are not needed to compile; the shared packages are built
# explicitly below instead of through their `prepare` scripts.
RUN npm ci --ignore-scripts
COPY tsconfig.base.json ./
COPY scripts/vitest-suites.mjs scripts/vitest-suites.d.mts scripts/
COPY packages packages
COPY apps apps
RUN npm run build:packages \
 && npm run build -w @guestit/api -w @guestit/worker -w @guestit/web

# ---------------------------------------------------------------- production dependencies
# --omit=optional would also drop typescript, which the lockfile marks
# devOptional (an optional peer of i18next in the web app), but it drops the
# native binary of @node-rs/argon2 (block B05) too: argon2 ships it as an
# optional package per platform. Both images load @guestit/backend, which
# loads argon2 when it starts, so both keep their optional dependencies,
# remove typescript explicitly and check that argon2 loads.
# npm nests a package under a workspace (apps/api/node_modules, ...) when the
# root already holds another version; those folders are copied too, so a
# nested runtime dependency cannot go missing from the image (block B03).
# mkdir keeps the COPY valid when nothing is nested.
FROM manifests AS api-deps
RUN npm ci --omit=dev --ignore-scripts -w @guestit/api \
 && rm -rf node_modules/typescript node_modules/.bin/tsc node_modules/.bin/tsserver \
 && node -e "require('@node-rs/argon2')" \
 && mkdir -p apps/api/node_modules packages/contracts/node_modules packages/observability/node_modules packages/backend/node_modules

FROM manifests AS worker-deps
RUN npm ci --omit=dev --ignore-scripts -w @guestit/worker \
 && rm -rf node_modules/typescript node_modules/.bin/tsc node_modules/.bin/tsserver \
 && node -e "require('@node-rs/argon2')" \
 && mkdir -p apps/worker/node_modules packages/contracts/node_modules packages/observability/node_modules packages/backend/node_modules

# ---------------------------------------------------------------- api
FROM ${NODE_IMAGE} AS api
ARG COMMIT_SHA
ENV NODE_ENV=production COMMIT_SHA=${COMMIT_SHA} PORT=3000
LABEL org.opencontainers.image.title="guestit-api" org.opencontainers.image.revision="${COMMIT_SHA}"
WORKDIR /app
COPY --from=api-deps /repo/package.json ./
COPY --from=api-deps /repo/node_modules node_modules
COPY --from=api-deps /repo/packages/contracts/node_modules packages/contracts/node_modules
COPY --from=api-deps /repo/packages/observability/node_modules packages/observability/node_modules
COPY --from=api-deps /repo/packages/backend/node_modules packages/backend/node_modules
COPY --from=api-deps /repo/apps/api/node_modules apps/api/node_modules
COPY --from=build /repo/packages/contracts/package.json packages/contracts/
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/packages/observability/package.json packages/observability/
COPY --from=build /repo/packages/observability/dist packages/observability/dist
COPY --from=build /repo/packages/backend/package.json packages/backend/
COPY --from=build /repo/packages/backend/dist packages/backend/dist
COPY --from=build /repo/apps/api/package.json apps/api/
COPY --from=build /repo/apps/api/dist apps/api/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:3000/health || exit 1
CMD ["node", "apps/api/dist/main.js"]

# ---------------------------------------------------------------- worker
FROM ${NODE_IMAGE} AS worker
ARG COMMIT_SHA
ENV NODE_ENV=production COMMIT_SHA=${COMMIT_SHA}
LABEL org.opencontainers.image.title="guestit-worker" org.opencontainers.image.revision="${COMMIT_SHA}"
WORKDIR /app
COPY --from=worker-deps /repo/package.json ./
COPY --from=worker-deps /repo/node_modules node_modules
COPY --from=worker-deps /repo/packages/contracts/node_modules packages/contracts/node_modules
COPY --from=worker-deps /repo/packages/observability/node_modules packages/observability/node_modules
COPY --from=worker-deps /repo/packages/backend/node_modules packages/backend/node_modules
COPY --from=worker-deps /repo/apps/worker/node_modules apps/worker/node_modules
COPY --from=build /repo/packages/contracts/package.json packages/contracts/
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/packages/observability/package.json packages/observability/
COPY --from=build /repo/packages/observability/dist packages/observability/dist
COPY --from=build /repo/packages/backend/package.json packages/backend/
COPY --from=build /repo/packages/backend/dist packages/backend/dist
COPY --from=build /repo/apps/worker/package.json apps/worker/
COPY --from=build /repo/apps/worker/dist apps/worker/dist
USER node
CMD ["node", "apps/worker/dist/main.js"]

# ---------------------------------------------------------------- web
FROM ${NGINX_IMAGE} AS web
ARG COMMIT_SHA
LABEL org.opencontainers.image.title="guestit-web" org.opencontainers.image.revision="${COMMIT_SHA}"
# A template (FEAT-021 part (b)): the entrypoint writes conf.d/default.conf with ${API_UPSTREAM} filled in.
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
COPY apps/web/security-headers.conf /etc/nginx/guestit/security-headers.conf
COPY apps/web/embed-headers.conf /etc/nginx/guestit/embed-headers.conf
COPY apps/web/staff-headers.conf /etc/nginx/guestit/staff-headers.conf
ENV API_UPSTREAM=http://api:3000 NGINX_RESOLVER=127.0.0.11
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
