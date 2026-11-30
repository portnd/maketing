# syntax=docker/dockerfile:1
#
# Agency OS images, built from one stage so they always share a commit and a lockfile.
#   --target worker   Temporal worker + outbox relay
#   --target api      HTTP API (default target). Also runs the migrator:
#                     ["node_modules/@agency-os/db/dist/cli/migrate-main.js"]
#
# Base images are pinned by digest (Renovate bumps them). Runtimes are distroless:
# no shell, no package manager, running as the unprivileged UID 65532.

ARG BUILD_IMAGE=node:24-trixie-slim@sha256:4d00acb4bcc42c454c4eb801526f7ad7f772ea3bd4fd168c5cc2e384abcbb9d4
# Debian 13: the Debian 12 variant still carried an unpatched libssl3 (Trivy, 2026-12-01).
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs24-debian13:nonroot@sha256:675c532423b908f9e56f9d60a4e62309b63cd2a3175acb90a46b96f7ee68e121

FROM ${BUILD_IMAGE} AS build
# Fail a piped RUN if any command in the pipe fails, not just the last one.
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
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
 && pnpm turbo run build --filter=@agency-os/api... --filter=@agency-os/worker... \
 && pnpm deploy --legacy --filter=@agency-os/api --prod /out/api \
 && pnpm deploy --legacy --filter=@agency-os/worker --prod /out/worker

# Temporal's npm package ships its Rust sources (with their own Cargo.lock files) and native
# binaries for every platform. Only the Linux binaries are loaded at runtime; dropping the rest
# shrinks the image and removes source-only dependencies (e.g. the optional S3 driver's
# aws-smithy-json, CVE-2026-18140) that are not part of the compiled module.
RUN find /out/worker/node_modules/.pnpm -path '*/@temporalio/core-bridge' -type d | while read -r bridge; do \
      rm -rf "$bridge/sdk-core" "$bridge/src" "$bridge/bridge-macros" "$bridge/Cargo.toml" "$bridge/Cargo.lock" \
             "$bridge/releases/aarch64-apple-darwin" "$bridge/releases/x86_64-apple-darwin" \
             "$bridge/releases/x86_64-pc-windows-msvc"; \
    done

FROM ${RUNTIME_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps
# Numeric UID of distroless `nonroot`, so orchestrators can verify it is not root.
USER 65532:65532

FROM runtime AS worker
COPY --from=build --chown=65532:65532 /out/worker ./
# Loads the pre-built workflow bundle (dist/workflow-bundle.js). No inbound ports.
CMD ["--import", "@opentelemetry/instrumentation/hook.mjs", "dist/main.js"]

FROM runtime AS api
COPY --from=build --chown=65532:65532 /out/api ./
EXPOSE 8080
# The OpenTelemetry ESM hook must load before the app so http/pg are instrumented.
CMD ["--import", "@opentelemetry/instrumentation/hook.mjs", "dist/main.js"]
