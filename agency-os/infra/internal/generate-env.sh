#!/bin/sh
# Creates .env with fresh random secrets, or adds the ones a newer release needs to an existing
# file. Never changes a value that is already there. Run on the server; the values never leave it.
set -eu
cd "$(dirname "$0")"
umask 077
secret() { openssl rand -base64 36 | tr -d '/+=\n' | cut -c1-40; }
# 32 random bytes, base64url without padding (the console's login-state key).
key32() { openssl rand 32 | openssl base64 -A | tr '+/' '-_' | tr -d '='; }

touch .env
chmod 600 .env
add() {
  if ! grep -q "^$1=" .env; then
    printf '%s=%s\n' "$1" "$2" >> .env
    echo "added $1"
  fi
}
add AGENCY_OS_VERSION "${AGENCY_OS_VERSION:-dev}"
add POSTGRES_OWNER_PASSWORD "$(secret)"
add APP_DB_PASSWORD "$(secret)"
add RELAY_DB_PASSWORD "$(secret)"
add KEYCLOAK_DB_PASSWORD "$(secret)"
add VALKEY_PASSWORD "$(secret)"
add KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD "$(secret)"
# Ops Console (ADR 0027).
add CONSOLE_CLIENT_SECRET "$(secret)"
add CONSOLE_VALKEY_PASSWORD "$(secret)"
add CONSOLE_LOGIN_STATE_KEY "$(key32)"
echo "$(pwd)/.env is complete (mode 600)"
