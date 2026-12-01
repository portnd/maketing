#!/bin/sh
# Forced command for the GitHub Actions deploy key on the stage 0 server. In
# ~/.ssh/authorized_keys the key is limited to this script:
#
#   restrict,command="/home/tnd/agency-os/bin/ci-deploy" ssh-ed25519 AAAA... agency-os-deploy
#
# so the only thing it can do is deploy one commit. The workflow runs
#   ssh tnd@host "deploy <40-hex commit>"
# and sends on stdin: one line "<registry user> <registry token>" (the job's short-lived
# GITHUB_TOKEN, read-only for packages), then a tar.gz of infra/internal at that commit.
#
# Steps: pull the commit's images into a throwaway Docker config, update the deploy files (the
# secrets in .env and models.env stay), start the new version, check health, and roll back
# automatically if the new version is unhealthy.
#
# Installed by hand, not by the deploy itself, so a commit cannot rewrite its own gatekeeper:
#   install -m 755 infra/internal/ci-deploy.sh ~/agency-os/bin/ci-deploy
set -eu
umask 077

ROOT=/home/tnd/agency-os
DEPLOY=$ROOT/deploy
REGISTRY=ghcr.io/portnd/maketing
SERVICES='api worker console mcp'
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
fail() { log "FAILED: $*" >&2; exit 1; }

# Split the command into words (no globbing: `deploy *` must not expand to file names).
set -f
# shellcheck disable=SC2086 # split on purpose
set -- ${SSH_ORIGINAL_COMMAND:-}
set +f
if [ "$#" -ne 2 ] || [ "$1" != deploy ]; then
  echo 'usage: deploy <40-hex commit sha>' >&2
  exit 64
fi
SHA=$2
case $SHA in *[!0-9a-f]*) echo 'commit must be 40 lowercase hex characters' >&2; exit 64 ;; esac
[ "${#SHA}" -eq 40 ] || { echo 'commit must be 40 lowercase hex characters' >&2; exit 64; }

# One deploy at a time.
exec 9>"$ROOT/.deploy.lock"
flock -n 9 || fail 'another deploy is running'

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT INT TERM

# 1. Credentials: one line from stdin, used once, in a Docker config that is deleted afterwards.
IFS=' ' read -r REGISTRY_USER REGISTRY_TOKEN || fail 'no registry credentials on stdin'
[ -n "$REGISTRY_USER" ] && [ -n "$REGISTRY_TOKEN" ] || fail 'empty registry credentials'

# 2. The deploy files at this commit (the rest of stdin).
mkdir "$WORK/bundle"
tar -xzf - -C "$WORK/bundle" --no-same-owner --no-same-permissions || fail 'bad deploy bundle'
for required in compose.yaml keycloak-setup.sh generate-env.sh roles.sql Caddyfile.snippet \
  postgres-init/10-keycloak.sh; do
  [ -f "$WORK/bundle/$required" ] || fail "bundle lacks $required"
done
rm -f "$WORK/bundle/.env" "$WORK/bundle/models.env" "$WORK/bundle/founder-initial-password"
# Secrets live only on the server: a bundle never brings or replaces one.
rm -rf "$WORK/bundle/secrets"

log "deploying $SHA"
export DOCKER_CONFIG="$WORK/docker"
mkdir "$DOCKER_CONFIG"
printf '%s' "$REGISTRY_TOKEN" | docker login ghcr.io -u "$REGISTRY_USER" --password-stdin >/dev/null \
  || fail 'registry login'
unset REGISTRY_TOKEN
for service in $SERVICES; do
  docker pull -q "$REGISTRY/agency-os-$service:$SHA" >/dev/null || fail "pull agency-os-$service"
  docker tag "$REGISTRY/agency-os-$service:$SHA" "agency-os-$service:$SHA"
done
docker logout ghcr.io >/dev/null 2>&1 || true
rm -rf "$DOCKER_CONFIG"
unset DOCKER_CONFIG
log 'images pulled'

# 3. Keep what is running now, for rollback.
cd "$DEPLOY"
PREVIOUS=$(sed -n 's/^AGENCY_OS_VERSION=//p' .env)
mkdir "$WORK/previous"
cp -R compose.yaml keycloak-setup.sh generate-env.sh roles.sql Caddyfile.snippet postgres-init \
  "$WORK/previous/"

set_version() { sed -i "s/^AGENCY_OS_VERSION=.*/AGENCY_OS_VERSION=$1/" .env; }

rollback() {
  log "rolling back to $PREVIOUS"
  cp -R "$WORK/previous/." "$DEPLOY/"
  set_version "$PREVIOUS"
  # No migrate step: migrations are forward-only and the previous code must run on the new
  # schema (expand/contract, ENGINEERING_STANDARDS).
  # shellcheck disable=SC2086 # one argument per service
  docker compose up -d --no-deps $SERVICES || true
  fail "$SHA was unhealthy; $PREVIOUS is running again"
}

# 4. Install the new deploy files, add any secret the new release needs, switch version.
cp -R "$WORK/bundle/." "$DEPLOY/"
chmod 755 keycloak-setup.sh generate-env.sh
./generate-env.sh >/dev/null
set_version "$SHA"
docker compose config -q || rollback

# 5. Start it. The one-shot steps (migrate, db-roles) run before the API and worker.
docker compose up -d --remove-orphans || rollback
./keycloak-setup.sh >/dev/null || rollback

# 6. Health, from inside the deployment's own network. The hostnames must be aliases on the
#    `internal` network (CI checks this: verify-compose.sh).
healthy() {
  docker run --rm --network agency-os-internal_internal --entrypoint sh \
    valkey/valkey:8.1-alpine -c \
    'wget -qO- -T 5 http://agency-os-api:8080/health/ready | grep -q ok &&
     wget -qO /dev/null -T 5 http://agency-os-console:3000/auth/signed-out &&
     wget -qO- -T 5 http://agency-os-mcp:8090/health/ready | grep -q ok' >/dev/null 2>&1
}
attempt=0
until healthy; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 30 ] || rollback
  sleep 4
done
log 'api, console and mcp are healthy'

# 7. The shared Caddy belongs to another project: never change it here, only report drift.
SNIPPET_BYTES=$(wc -c < Caddyfile.snippet)
if ! tail -c "$SNIPPET_BYTES" /home/tnd/kg/Caddyfile | cmp -s - Caddyfile.snippet; then
  log 'WARNING: Caddyfile.snippet changed; apply it to the shared Caddy by hand (README)'
fi

# 8. Keep the images of this release and the previous one only.
docker images --format '{{.Repository}}:{{.Tag}}' \
  | grep -E '^(ghcr\.io/portnd/maketing/)?agency-os-(api|worker|console):' \
  | grep -vE ":($SHA|$PREVIOUS)\$" \
  | xargs -r docker rmi >/dev/null 2>&1 || true

printf '%s %s (previous %s)\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SHA" "$PREVIOUS" >> "$ROOT/deploys.log"
log "deployed $SHA"
