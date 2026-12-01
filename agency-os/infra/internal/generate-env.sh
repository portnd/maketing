#!/bin/sh
# Creates .env with fresh random secrets, once. Refuses to overwrite an existing file.
# Run on the server; the values never leave it.
set -eu
cd "$(dirname "$0")"
umask 077
if [ -e .env ]; then echo ".env already exists; not overwriting" >&2; exit 1; fi
secret() { openssl rand -base64 36 | tr -d '/+=\n' | cut -c1-40; }
cat > .env <<ENV
AGENCY_OS_VERSION=${AGENCY_OS_VERSION:-dev}
POSTGRES_OWNER_PASSWORD=$(secret)
APP_DB_PASSWORD=$(secret)
RELAY_DB_PASSWORD=$(secret)
KEYCLOAK_DB_PASSWORD=$(secret)
VALKEY_PASSWORD=$(secret)
KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD=$(secret)
ENV
chmod 600 .env
echo "wrote $(pwd)/.env (mode 600)"
