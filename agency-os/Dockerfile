# syntax=docker/dockerfile:1
#
# Agency OS API image. One image, two commands:
#   API:       (default CMD)
#   Migrator:  ["node_modules/@agency-os/db/dist/cli/migrate-main.js"]
#
# Base images are pinned by digest (Renovate bumps them). The runtime is
# distroless: no shell, no package manager, runs as the unprivileged `nonroot` user.

ARG BUILD_IMAGE=node:24-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4
# Debian 13: the Debian 12 variant still carried an unpatched libssl3 (Trivy, 2026-12-01).
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian13:nonroot@sha256:675c532423b908f9e56f9d60a4e62309b63cd2a3175acb90a46b96f7ee68e121

FROM ${BUILD_IMAGE} AS build
ENV CI=true \
    PNPM_HOME=/pnpm \
    npm_config_store_dir=/pnpm/store \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm
WORKDIR /repo

COPY . .
# Frozen lockfile + the workspace supply-chain policy (minimumReleaseAge, reviewed build
# scripts) apply here exactly as in CI. Cache mounts keep rebuilds fast.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=cache,id=pnpm-metadata,target=/root/.cache/pnpm \
    pnpm install --frozen-lockfile \
 && pnpm turbo run build --filter=@agency-os/api... \
 && pnpm deploy --legacy --filter=@agency-os/api --prod /out/api

FROM ${RUNTIME_IMAGE} AS runtime
WORKDIR /app
COPY --from=build --chown=65532:65532 /out/api ./
ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps
# Numeric UID of distroless `nonroot`, so orchestrators can verify it is not root.
USER 65532:65532
EXPOSE 8080
# The OpenTelemetry ESM hook must load before the app so http/pg are instrumented.
CMD ["--import", "@opentelemetry/instrumentation/hook.mjs", "dist/main.js"]
